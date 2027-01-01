INSERT INTO workspaces(id,project_id,name,branch,base_branch,status,harness,created_at,archived_at,worktree_path)
VALUES ('archive','dev-project','Archive','archive','main','archived','codex',201,300,NULL),
       ('second','dev-project','Second','second','main','idle','codex',200,NULL,'/synthetic/second')
