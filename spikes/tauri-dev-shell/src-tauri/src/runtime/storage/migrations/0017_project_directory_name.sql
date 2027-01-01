ALTER TABLE projects ADD COLUMN directory_name TEXT;
    CREATE UNIQUE INDEX uidx_projects_directory_name
      ON projects (directory_name COLLATE NOCASE)
      WHERE directory_name IS NOT NULL;
