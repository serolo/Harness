CREATE TABLE project_settings (
        project_id    TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        settings_json TEXT NOT NULL,
        updated_at    INTEGER NOT NULL
      );
