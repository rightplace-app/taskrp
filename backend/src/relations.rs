//! Relations between tickets and between groups, outcome options, priority and the readiness
//! computed from them. Design: Docs "RightPlace" > Task Manager > "Task relations and node view.md";
//! plan: "Task relations implementation plan.md" (W1 to W4).
use super::*;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

/// 005: relations, outcome options, priority, outcome and pipelines. Additive: older builds
/// ignore the new columns and tables.
pub const RELATIONS_MIGRATION: &str = "\
ALTER TABLE tasks ADD COLUMN priority TEXT;
ALTER TABLE tasks ADD COLUMN outcome TEXT;
CREATE TABLE task_relations (id TEXT PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL,
  from_id TEXT NOT NULL, to_id TEXT NOT NULL, when_options TEXT, created_at INTEGER NOT NULL);
CREATE INDEX task_relations_to ON task_relations(to_id);
CREATE TABLE task_outcome_options (task_id TEXT NOT NULL, option_id TEXT NOT NULL, label TEXT NOT NULL,
  rank INTEGER NOT NULL, PRIMARY KEY(task_id, option_id));
CREATE TABLE pipelines (id TEXT PRIMARY KEY, title TEXT NOT NULL, state TEXT NOT NULL,
  created_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER);
CREATE TABLE pipeline_steps (pipeline_id TEXT NOT NULL, step_id TEXT NOT NULL, task_id TEXT NOT NULL,
  title_snapshot TEXT NOT NULL, rank INTEGER NOT NULL, state TEXT NOT NULL, attempt INTEGER NOT NULL,
  runner TEXT, runner_kind TEXT, progress TEXT, heartbeat_at INTEGER,
  PRIMARY KEY(pipeline_id, step_id));
CREATE INDEX pipeline_steps_task ON pipeline_steps(task_id);
CREATE TABLE pipeline_events (pipeline_id TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL,
  PRIMARY KEY(pipeline_id, id));";

/// Priority values in order; `none` is the absent value.
pub const PRIORITIES: [&str; 4] = ["urgent", "high", "medium", "low"];
const SCOPES: [&str; 2] = ["task", "group"];
const KINDS: [&str; 3] = ["blocks", "related", "duplicate"];

pub fn finished(status: &str) -> bool {
    status == "done" || status == "canceled"
}

/// 0 for urgent .. 3 for low, 4 for none.
pub fn priority_rank(task: &Value) -> usize {
    task["priority"].as_str().and_then(|p| PRIORITIES.iter().position(|x| *x == p)).unwrap_or(PRIORITIES.len())
}

/// The deterministic row id, so two devices adding the same edge write one row.
pub fn relation_id(scope: &str, kind: &str, from: &str, to: &str) -> String {
    let (a, b) = if kind == "related" && to < from { (to, from) } else { (from, to) };
    format!("rel:{scope}:{kind}:{a}:{b}")
}

// ---------------------------------------------------------------------------
// The board as flat nodes.

/// A task of the board with what readiness needs.
#[derive(Clone)]
pub struct Node {
    pub id: String,
    pub status: String,
    pub outcome: Option<String>,
    pub archived: bool,
    /// The group of its top-level ancestor (`None` for the ungrouped home).
    pub group: Option<String>,
    pub order: usize,
    pub priority: usize,
}

pub fn nodes(tasks: &Value) -> Vec<Node> {
    fn walk(tasks: &Value, group: Option<&str>, top: bool, out: &mut Vec<Node>) {
        for t in tasks.as_array().into_iter().flatten() {
            let own = if top { t["groupId"].as_str() } else { group };
            out.push(Node {
                id: t["id"].as_str().unwrap_or_default().to_owned(),
                status: t["status"].as_str().unwrap_or_default().to_owned(),
                outcome: t["outcome"].as_str().map(str::to_owned),
                archived: t.get("archivedAt").is_some_and(|a| !a.is_null()),
                group: own.map(str::to_owned),
                order: out.len(),
                priority: priority_rank(t),
            });
            walk(&t["children"], own, false, out);
        }
    }
    let mut out = Vec::new();
    walk(tasks, None, true, &mut out);
    out
}

/// A relation row as methods return it.
#[derive(Clone)]
pub struct Rel {
    pub id: String,
    pub scope: String,
    pub kind: String,
    pub from: String,
    pub to: String,
    pub when: Option<Vec<String>>,
}

impl Rel {
    pub fn json(&self) -> Value {
        json!({"id":self.id,"scope":self.scope,"kind":self.kind,"from":self.from,"to":self.to,"when":self.when})
    }
}

pub fn load_relations(ctx: &Ctx) -> Res<Vec<Rel>> {
    let rows = query(ctx, "SELECT id,scope,kind,from_id,to_id,when_options FROM task_relations ORDER BY created_at,id", json!([]))?;
    Ok(rows
        .iter()
        .map(|r| Rel {
            id: to_js_string(&r["id"]),
            scope: to_js_string(&r["scope"]),
            kind: to_js_string(&r["kind"]),
            from: to_js_string(&r["from_id"]),
            to: to_js_string(&r["to_id"]),
            when: r["when_options"]
                .as_str()
                .and_then(|w| serde_json::from_str::<Vec<String>>(w).ok()),
        })
        .collect())
}

pub fn load_options(ctx: &Ctx, task_id: &str) -> Res<Vec<(String, String)>> {
    let rows = query(ctx, "SELECT option_id,label FROM task_outcome_options WHERE task_id=? ORDER BY rank,option_id", json!([task_id]))?;
    Ok(rows.iter().map(|r| (to_js_string(&r["option_id"]), to_js_string(&r["label"]))).collect())
}

/// Task id → its outcome options, for `db::load`.
pub fn all_options(ctx: &Ctx) -> Res<HashMap<String, Vec<Value>>> {
    let mut out: HashMap<String, Vec<Value>> = HashMap::new();
    for r in query(ctx, "SELECT task_id,option_id,label FROM task_outcome_options ORDER BY task_id,rank,option_id", json!([]))? {
        out.entry(to_js_string(&r["task_id"])).or_default().push(json!({"id":r["option_id"],"label":r["label"]}));
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Outcome rules (plan W2), shared by `updateTask` and the pipeline methods.

/// The outcome to store after a status change, or the refusal. `requested` is `Some` when the
/// caller passed `outcome` (`Some(None)` = null).
pub fn resolve_outcome(
    options: &[(String, String)],
    status: &str,
    stored: Option<&str>,
    requested: Option<Option<&str>>,
) -> Res<Option<String>> {
    if options.is_empty() {
        if requested.is_some_and(|r| r.is_some()) {
            return fail("outcome_without_options");
        }
        return Ok(None);
    }
    if status != "done" {
        return Ok(None);
    }
    let chosen = match requested {
        Some(r) => r,
        None => stored,
    };
    match chosen {
        None => fail("outcome_required"),
        Some(id) if !options.iter().any(|(o, _)| o == id) => fail_with("outcome_invalid", json!({"outcome": id})),
        Some(id) => Ok(Some(id.to_owned())),
    }
}

// ---------------------------------------------------------------------------
// Readiness (plan W4): pure, on plain values.

struct Edge<'a> {
    relation: &'a str,
    source: &'a str,
    when: Option<&'a [String]>,
}

/// Incoming `blocks` edges per task, group edges expanded to every task of the source group.
fn incoming<'a>(nodes: &'a [Node], rels: &'a [Rel]) -> HashMap<&'a str, Vec<Edge<'a>>> {
    let live: HashMap<&str, &Node> = nodes.iter().filter(|n| !n.archived).map(|n| (n.id.as_str(), n)).collect();
    let mut by_group: HashMap<&str, Vec<&str>> = HashMap::new();
    for n in live.values() {
        if let Some(g) = n.group.as_deref() {
            by_group.entry(g).or_default().push(n.id.as_str());
        }
    }
    for members in by_group.values_mut() {
        members.sort_by_key(|id| live[id].order);
    }
    let mut out: HashMap<&str, Vec<Edge>> = HashMap::new();
    for r in rels.iter().filter(|r| r.kind == "blocks") {
        if r.scope == "task" {
            if live.contains_key(r.from.as_str()) && live.contains_key(r.to.as_str()) {
                out.entry(r.to.as_str()).or_default().push(Edge { relation: &r.id, source: &r.from, when: r.when.as_deref() });
            }
        } else if r.scope == "group" {
            let sources = by_group.get(r.from.as_str()).cloned().unwrap_or_default();
            for target in by_group.get(r.to.as_str()).cloned().unwrap_or_default() {
                for source in &sources {
                    out.entry(target).or_default().push(Edge { relation: &r.id, source, when: None });
                }
            }
        }
    }
    out
}

/// Tasks on a cycle of incoming edges (Tarjan, iterative).
fn cycle_members(nodes: &[Node], inc: &HashMap<&str, Vec<Edge>>) -> HashSet<String> {
    let mut succ: HashMap<&str, Vec<&str>> = HashMap::new();
    for (target, edges) in inc {
        for e in edges {
            succ.entry(e.source).or_default().push(target);
        }
    }
    let ids: Vec<&str> = nodes.iter().filter(|n| !n.archived).map(|n| n.id.as_str()).collect();
    let mut index: HashMap<&str, usize> = HashMap::new();
    let mut low: HashMap<&str, usize> = HashMap::new();
    let mut on_stack: HashSet<&str> = HashSet::new();
    let mut stack: Vec<&str> = Vec::new();
    let mut out = HashSet::new();
    let mut counter = 0;
    for &start in &ids {
        if index.contains_key(start) {
            continue;
        }
        let mut work: Vec<(&str, usize)> = vec![(start, 0)];
        index.insert(start, counter);
        low.insert(start, counter);
        counter += 1;
        stack.push(start);
        on_stack.insert(start);
        while let Some(&mut (v, ref mut i)) = work.last_mut() {
            let next = succ.get(v).and_then(|s| s.get(*i)).copied();
            *i += 1;
            match next {
                Some(w) if !index.contains_key(w) => {
                    index.insert(w, counter);
                    low.insert(w, counter);
                    counter += 1;
                    stack.push(w);
                    on_stack.insert(w);
                    work.push((w, 0));
                }
                Some(w) => {
                    if on_stack.contains(w) {
                        let l = low[v].min(index[w]);
                        low.insert(v, l);
                    }
                }
                None => {
                    work.pop();
                    if let Some(&(parent, _)) = work.last() {
                        let l = low[parent].min(low[v]);
                        low.insert(parent, l);
                    }
                    if low[v] == index[v] {
                        let mut component = Vec::new();
                        while let Some(w) = stack.pop() {
                            on_stack.remove(w);
                            component.push(w);
                            if w == v {
                                break;
                            }
                        }
                        let self_loop = succ.get(v).is_some_and(|s| s.contains(&v));
                        if component.len() > 1 || self_loop {
                            out.extend(component.into_iter().map(str::to_owned));
                        }
                    }
                }
            }
        }
    }
    out
}

/// Task id → `{state, reasons}` for every unfinished, unarchived task.
/// States: `ready`, `blocked`, `skipped`, `cycle` (design section 4).
pub fn readiness(tasks: &Value, rels: &[Rel]) -> Map<String, Value> {
    let nodes = nodes(tasks);
    let inc = incoming(&nodes, rels);
    let cycles = cycle_members(&nodes, &inc);
    let by_id: HashMap<&str, &Node> = nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let mut memo: HashMap<String, (String, Vec<Value>)> = HashMap::new();

    fn state_of(
        id: &str,
        by_id: &HashMap<&str, &Node>,
        inc: &HashMap<&str, Vec<Edge>>,
        cycles: &HashSet<String>,
        memo: &mut HashMap<String, (String, Vec<Value>)>,
    ) -> String {
        if let Some((s, _)) = memo.get(id) {
            return s.clone();
        }
        let node = by_id[id];
        if finished(&node.status) {
            return "finished".into();
        }
        if cycles.contains(id) {
            memo.insert(id.into(), ("cycle".into(), vec![]));
            return "cycle".into();
        }
        let mut reasons = Vec::new();
        let (mut dead, mut pending) = (false, false);
        for e in inc.get(id).map(Vec::as_slice).unwrap_or(&[]) {
            let source = by_id[e.source];
            let edge = if finished(&source.status) {
                match e.when {
                    None => "satisfied",
                    Some(when) => {
                        if source.status == "done" && source.outcome.as_ref().is_some_and(|o| when.contains(o)) {
                            "satisfied"
                        } else {
                            "dead"
                        }
                    }
                }
            } else {
                match state_of(e.source, by_id, inc, cycles, memo).as_str() {
                    "skipped" => "dead",
                    _ => "pending",
                }
            };
            match edge {
                "dead" => dead = true,
                "pending" => pending = true,
                _ => continue,
            }
            reasons.push(json!({"relationId": e.relation, "sourceId": e.source, "edge": edge}));
        }
        let state = if dead { "skipped" } else if pending { "blocked" } else { "ready" };
        memo.insert(id.into(), (state.into(), reasons));
        state.into()
    }

    let mut out = Map::new();
    for n in nodes.iter().filter(|n| !n.archived && !finished(&n.status)) {
        state_of(&n.id, &by_id, &inc, &cycles, &mut memo);
        let (state, reasons) = memo[&n.id].clone();
        out.insert(n.id.clone(), json!({"state": state, "reasons": reasons}));
    }
    out
}

// ---------------------------------------------------------------------------
// Cycle check for a new `blocks` edge (plan W3).

/// The path from `to` back to `from` if the new edge would close a cycle, as plain ids.
/// Nodes: `t:<task>`, and per group `d:<group>` (the group is finished) and `s:<group>` (the
/// group may start). A task feeds `d:` of its group; `s:` of its group feeds the task.
pub fn would_cycle(nodes: &[Node], rels: &[Rel], scope: &str, from: &str, to: &str) -> Option<Vec<String>> {
    let mut succ: HashMap<String, Vec<String>> = HashMap::new();
    let mut add = |a: String, b: String| succ.entry(a).or_default().push(b);
    for n in nodes {
        if let Some(g) = &n.group {
            add(format!("t:{}", n.id), format!("d:{g}"));
            add(format!("s:{g}"), format!("t:{}", n.id));
        }
    }
    for r in rels.iter().filter(|r| r.kind == "blocks") {
        match r.scope.as_str() {
            "task" => add(format!("t:{}", r.from), format!("t:{}", r.to)),
            "group" => add(format!("d:{}", r.from), format!("s:{}", r.to)),
            _ => {}
        }
    }
    let (start, goal) = if scope == "group" { (format!("s:{to}"), format!("d:{from}")) } else { (format!("t:{to}"), format!("t:{from}")) };
    let mut parent: HashMap<String, String> = HashMap::new();
    let mut seen: HashSet<String> = HashSet::from([start.clone()]);
    let mut queue = VecDeque::from([start.clone()]);
    while let Some(v) = queue.pop_front() {
        if v == goal {
            let mut path = vec![v.clone()];
            let mut cur = v;
            while let Some(p) = parent.get(&cur) {
                path.push(p.clone());
                cur = p.clone();
            }
            path.reverse();
            let mut ids: Vec<String> = Vec::new();
            for p in path {
                let id = p[2..].to_owned();
                if ids.last() != Some(&id) {
                    ids.push(id);
                }
            }
            return Some(ids);
        }
        for w in succ.get(&v).cloned().unwrap_or_default() {
            if seen.insert(w.clone()) {
                parent.insert(w.clone(), v.clone());
                queue.push_back(w);
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Methods.

fn when_param(o: &Obj) -> Result<Option<Vec<String>>, MethodError> {
    match o.get("when") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(_)) => {
            let list = str_list(o, "when")?;
            if list.is_empty() {
                return Err(params_invalid());
            }
            Ok(Some(list))
        }
        Some(_) => Err(params_invalid()),
    }
}

fn check_when(ctx: &Ctx, from: &str, when: &[String]) -> Res<()> {
    let options = load_options(ctx, from)?;
    if when.iter().all(|w| options.iter().any(|(o, _)| o == w)) {
        Ok(())
    } else {
        fail_with("relation_condition_invalid", json!({"when": when}))
    }
}

pub fn add_relation(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let scope = opt_enum(&o, "scope", &SCOPES)?.unwrap_or_else(|| "task".into());
    let kind = opt_enum(&o, "kind", &KINDS)?.ok_or_else(params_invalid)?;
    let from = req_str(&o, "from")?;
    let to = req_str(&o, "to")?;
    let when = when_param(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, board| {
        if from == to {
            return fail("relation_self");
        }
        let nodes = nodes(&board["tasks"]);
        if scope == "task" {
            for id in [&from, &to] {
                if !nodes.iter().any(|n| &n.id == id) {
                    return fail_with("relation_endpoint_missing", json!({"id": id}));
                }
            }
        } else {
            if kind == "duplicate" {
                return fail("relation_kind_invalid");
            }
            for id in [&from, &to] {
                if id == "all" || id == "tasks" {
                    return fail("fixed_group");
                }
                if groups::require_group(ctx, id).is_err() {
                    return fail_with("relation_endpoint_missing", json!({"id": id}));
                }
            }
        }
        if let Some(when) = &when {
            if kind != "blocks" || scope != "task" {
                return fail_with("relation_condition_invalid", json!({"when": when}));
            }
            check_when(ctx, &from, when)?;
        }
        let rels = load_relations(ctx)?;
        let id = relation_id(&scope, &kind, &from, &to);
        if rels.iter().any(|r| r.id == id) {
            return Ok(json!({"id": id}));
        }
        if kind == "blocks" {
            if let Some(path) = would_cycle(&nodes, &rels, &scope, &from, &to) {
                return fail_with("relation_cycle", json!({"path": path}));
            }
        }
        let mut writes = vec![db::stmt(
            "INSERT INTO task_relations(id,scope,kind,from_id,to_id,when_options,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
            json!([id, scope, kind, from, to, when.as_ref().map(|w| json!(w).to_string()), now_sec()]),
        )];
        if kind == "duplicate" {
            writes.push(db::stmt(
                "UPDATE tasks SET status='canceled',outcome=NULL,updated_at=? WHERE id=?",
                json!([now_sec(), from]),
            ));
        }
        db::commit_with(ctx, entry, writes, None)?;
        Ok(json!({"id": id}))
    })?)
}

pub fn remove_relation(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "relationId")?;
    let rid = bound_resource(ctx, &o)?;
    db::locked(ctx, &rid, |entry| {
        if query(ctx, "SELECT id FROM task_relations WHERE id=?", json!([id]))?.is_empty() {
            return fail_with("relation_not_found", json!({"relationId": id}));
        }
        db::commit_with(ctx, entry, vec![db::stmt("DELETE FROM task_relations WHERE id=?", json!([id]))], None)
    })?;
    Ok(Value::Null)
}

pub fn set_relation_condition(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "relationId")?;
    if !o.contains_key("when") {
        return Err(params_invalid());
    }
    let when = when_param(&o)?;
    let rid = bound_resource(ctx, &o)?;
    db::locked(ctx, &rid, |entry| {
        let Some(rel) = load_relations(ctx)?.into_iter().find(|r| r.id == id) else {
            return fail_with("relation_not_found", json!({"relationId": id}));
        };
        if let Some(when) = &when {
            if rel.kind != "blocks" || rel.scope != "task" {
                return fail_with("relation_condition_invalid", json!({"when": when}));
            }
            check_when(ctx, &rel.from, when)?;
        }
        db::commit_with(
            ctx,
            entry,
            vec![db::stmt(
                "UPDATE task_relations SET when_options=? WHERE id=?",
                json!([when.as_ref().map(|w| json!(w).to_string()), id]),
            )],
            None,
        )
    })?;
    Ok(Value::Null)
}

pub fn list_relations(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task = opt_str(&o, "taskId")?;
    let group = opt_str(&o, "groupId")?;
    let rid = bound_resource(ctx, &o)?;
    let rels = db::locked(ctx, &rid, |_| load_relations(ctx))?;
    let keep = |r: &Rel| match (&task, &group) {
        (Some(t), _) => r.scope == "task" && (&r.from == t || &r.to == t),
        (None, Some(g)) => r.scope == "group" && (&r.from == g || &r.to == g),
        (None, None) => true,
    };
    Ok(Value::Array(rels.iter().filter(|r| keep(r)).map(Rel::json).collect()))
}

/// Replaces a ticket's outcome options. Kept ids keep their conditions.
pub fn set_outcome_options(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let Some(Value::Array(items)) = o.get("options") else {
        return Err(params_invalid());
    };
    let mut options: Vec<(String, String)> = Vec::new();
    for (i, item) in items.iter().enumerate() {
        let Value::Object(item) = item else { return Err(params_invalid()) };
        let label = trim(&req_str(item, "label")?).to_owned();
        if label.is_empty() {
            return Err(params_invalid());
        }
        let id = match opt_str(item, "id")? {
            Some(id) if !id.is_empty() => id,
            _ => format!("opt-{}-{i}", new_uuid()),
        };
        if options.iter().any(|(x, _)| *x == id) {
            return Err(params_invalid());
        }
        options.push((id, label));
    }
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, board| {
        let Some(task) = nodes(&board["tasks"]).into_iter().find(|n| n.id == task_id) else {
            return fail_with("task_not_found", json!({ "taskId": task_id }));
        };
        let keeps = |id: &str| options.iter().any(|(o, _)| o == id);
        if task.status == "done" && task.outcome.as_deref().is_some_and(|o| !keeps(o)) {
            return fail("outcome_in_use");
        }
        for r in load_relations(ctx)?.iter().filter(|r| r.from == task_id) {
            if r.when.iter().flatten().any(|w| !keeps(w)) {
                return fail_with("option_in_use", json!({"relationId": r.id}));
            }
        }
        let mut writes = Vec::new();
        for (old, _) in load_options(ctx, &task_id)? {
            if !keeps(&old) {
                writes.push(db::stmt("DELETE FROM task_outcome_options WHERE task_id=? AND option_id=?", json!([task_id, old])));
            }
        }
        for (rank, (id, label)) in options.iter().enumerate() {
            writes.push(db::stmt(
                "INSERT INTO task_outcome_options(task_id,option_id,label,rank) VALUES(?,?,?,?) ON CONFLICT(task_id,option_id) DO UPDATE SET label=excluded.label,rank=excluded.rank",
                json!([task_id, id, label, rank]),
            ));
        }
        db::commit_with(ctx, entry, writes, None)?;
        Ok(Value::Array(options.iter().map(|(id, label)| json!({"id": id, "label": label})).collect()))
    })?)
}

/// Relations and readiness added to a loaded board for `getStage`.
pub fn decorate(ctx: &Ctx, board: &mut Value) -> Res<()> {
    let rels = load_relations(ctx)?;
    board["readiness"] = Value::Object(readiness(&board["tasks"], &rels));
    board["relations"] = Value::Array(rels.iter().map(Rel::json).collect());
    Ok(())
}

/// Ids in proposal order: topological over the readiness edges among `ids`, ties by priority
/// then board order; tasks left on a cycle follow in board order.
pub fn proposal_order(tasks: &Value, rels: &[Rel], ids: &[String]) -> Vec<String> {
    let nodes = nodes(tasks);
    let chosen: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let info: HashMap<&str, &Node> = nodes.iter().filter(|n| chosen.contains(n.id.as_str())).map(|n| (n.id.as_str(), n)).collect();
    let inc = incoming(&nodes, rels);
    let mut indeg: HashMap<&str, usize> = info.keys().map(|k| (*k, 0)).collect();
    let mut succ: HashMap<&str, Vec<&str>> = HashMap::new();
    for (target, edges) in &inc {
        if !info.contains_key(target) {
            continue;
        }
        let mut sources: Vec<&str> = edges.iter().map(|e| e.source).filter(|s| info.contains_key(s)).collect();
        sources.sort();
        sources.dedup();
        for s in sources {
            *indeg.get_mut(target).unwrap() += 1;
            succ.entry(s).or_default().push(target);
        }
    }
    let key = |id: &str| (info[id].priority, info[id].order);
    let mut ready: BTreeMap<(usize, usize), &str> = indeg.iter().filter(|(_, d)| **d == 0).map(|(id, _)| (key(id), *id)).collect();
    let mut out = Vec::new();
    while let Some((_, id)) = ready.pop_first() {
        out.push(id.to_owned());
        for t in succ.get(id).cloned().unwrap_or_default() {
            let d = indeg.get_mut(t).unwrap();
            *d -= 1;
            if *d == 0 {
                ready.insert(key(t), t);
            }
        }
    }
    let mut rest: Vec<&&Node> = info.values().filter(|n| !out.contains(&n.id)).collect();
    rest.sort_by_key(|n| n.order);
    out.extend(rest.into_iter().map(|n| n.id.clone()));
    out
}
