INSERT INTO projects(id,name,origin_url,default_branch,repo_path,created_at,directory_name)
  VALUES ('p','p','synthetic','main','/fixture',0,'fixture');
INSERT INTO workspaces(id,project_id,name,branch,base_branch,harness,created_at,status,archived_at)
  VALUES ('w','p','active','a','main','codex',0,'working',NULL),
         ('idle','p','idle','b','main','codex',0,'idle',NULL),
         ('old','p','old','c','main','codex',0,'working',1),
         ('other','p','other','d','main','codex',0,'working',NULL);
INSERT INTO chat_contexts(id,workspace_id,label,position,created_at)
  SELECT id,id,'Tab',0,0 FROM workspaces;
INSERT INTO turns(id,workspace_id,idx,status,started_at,context_id,reverted_at)
  VALUES ('a','w',0,'streaming',100,'w',NULL),
         ('b','w',1,'streaming',110,'w',NULL),
         ('c','w',2,'streaming',500,'w',NULL),
         ('d','idle',0,'streaming',10,'idle',NULL),
         ('e','old',0,'streaming',10,'old',NULL),
         ('f','other',0,'streaming',10,NULL,NULL),
         ('g','other',1,'streaming',10,'other',11),
         ('h','other',2,'completed',10,'other',NULL);
INSERT INTO events(id,turn_id,kind,payload_json,ts)
  VALUES ('1','a','text','{}',120),('2','a','text','{}',190),
         ('3','b','text','{}',900),('4','c','text','{}',410);
