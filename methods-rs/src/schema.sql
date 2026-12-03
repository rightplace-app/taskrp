CREATE TABLE board (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, slug TEXT NOT NULL, description TEXT,
  canvas TEXT, archived INTEGER NOT NULL, version INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE groups (id TEXT PRIMARY KEY, title TEXT NOT NULL, rank INTEGER NOT NULL);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, parent_id TEXT, group_id TEXT, rank INTEGER NOT NULL,
  title TEXT NOT NULL, status TEXT NOT NULL, content TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX task_parent ON tasks(parent_id, rank);
CREATE TABLE task_links (
  task_id TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, rank INTEGER NOT NULL,
  PRIMARY KEY(task_id, kind, ref)
);
CREATE TABLE labels (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL);
CREATE TABLE comments (task_id TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(task_id,id));
CREATE TABLE activity (task_id TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(task_id,id));
CREATE TABLE attachments (task_id TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(task_id,id));
CREATE TABLE read_marks (task_id TEXT PRIMARY KEY, read_at INTEGER NOT NULL);
