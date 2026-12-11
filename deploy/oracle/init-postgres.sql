\getenv app_password POSTGRES_APP_PASSWORD

CREATE EXTENSION IF NOT EXISTS vector;
CREATE ROLE tracepilot_app LOGIN PASSWORD :'app_password';
ALTER DATABASE tracepilot OWNER TO tracepilot_app;
