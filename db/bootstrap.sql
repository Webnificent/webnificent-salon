-- One-off, run as a Postgres superuser before the first migration:
--   psql -v owner_pw="'...'" -v app_pw="'...'" -f db/bootstrap.sql
-- wn_owner owns the tables and runs migrations, the worker and platform-admin work.
-- wn_app is what the web app uses for salon data; it does not own the tables, so row-level security always applies.
CREATE ROLE wn_owner LOGIN PASSWORD :owner_pw;
CREATE ROLE wn_app LOGIN PASSWORD :app_pw NOBYPASSRLS;
CREATE DATABASE webnificent OWNER wn_owner;
\c webnificent
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
