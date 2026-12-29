# Views

Status: design, not built (2026-12-29). Owner's request: board message 7082afe6; ticket e456ffaa. Mockup:
[views-mockup.html](mockups/views-mockup.html).

A view is a saved filter over the board's tickets with its own look. The model is Linear's (read 2026-12-29: linear.app/docs `custom-views`, `filters`,
`display-options`, `favorites`).

| Linear | Here |
|---|---|
| Views of issues, projects, initiatives | Of tickets. A board has no projects; its groups and pipelines are filters |
| Workspace and team views | Only me, or everyone on this board |
| Filters with operators, AND and OR in nested groups | The same operators; all filters together, one level. OR within one filter ("Status is any of") |
| List and board, grouping, ordering, displayed properties; "Set as default" for others | The board's six layouts, group by, sort by; saved in the view |
| Star puts a view into the sidebar | The same, for each person |
| Copy link, duplicate, edit, owner, subscribe | The same, except subscribe (later) |

The pages do not say what happens to a saved view when somebody changes a filter in it. Here a change is the person's own until they press **Save**
(whoever may change the view) or **Save as new**; **Reset** goes back.

## Filters

| Field | Operators | Values |
|---|---|---|
| Status, priority | is any of, is not | the board's |
| Assignee, creator | is any of, is not, is empty | Me, a person, an agent, any agent |
| Label | includes any of, all of, none of | the board's |
| Group, folder, pipeline | is any of, is not | the board's |
| Due, start, created, updated, done | before, after, in | a date, or relative: today, this week, last 7 days |
| Relation | is blocked, blocks, has subtasks, is a subtask | |
| Decision | waits for an answer | |
| Text | contains | |

"Me" and relative dates are stored as words: a shared view shows each person their own.

## Stored (new, needs the owner's yes)

- `views(id TEXT PRIMARY KEY, record TEXT NOT NULL)`, synced: name, description, icon colour, owner (account), `who` (`me` or `board`), filters, layout,
  group by, sort by, rank. One row for each view.
- Stars: a row for each account and view in the table that already keeps one person's message folders (`message_mine`), kind `view-star`.
- "Only me" is left out of everybody else's page. It is in the same database, so it is hidden and not protected, as with decisions.
- The change of an open view that is not saved: Applet State, on this computer.

## Page

- Sidebar: **Views** with the icon All tickets has today (`Layers`); All tickets gets `ListTodo`. Starred views under it, with their number of tickets.
- The Views page: All, Mine, Everyone's; name, who sees it, owner, number, star. New view.
- An open view: filter chips over the layout it was saved with. The existing layouts are used as they are, over the filtered tickets.
- "Save as view" also stands in All tickets and in a group as soon as a filter is set there. The filter bar replaces the label and status filters of
  today everywhere, so there is one way to filter.
- Changing: the owner of a view, and owner and admin of the board. Others: Save as new.

## Agents

`listViews`, `getView` (its tickets), `saveView`, `deleteView`; skill `use-views`: "show me what waits for review" finds the view.

## Order

1. Filter engine and bar, with tests over every operator. 2. Table, methods, Views page, sidebar, stars. 3. Group by and sort by in the layouts. 4. Methods
for agents, skill. The board has 1,265 tickets: filtering runs in the page over what it already holds, no new read.
