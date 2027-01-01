DROP INDEX IF EXISTS uidx_workspaces_project_id_name;
    CREATE UNIQUE INDEX uidx_workspaces_project_id_name
      ON workspaces (project_id, name)
      WHERE status <> 'archived';
