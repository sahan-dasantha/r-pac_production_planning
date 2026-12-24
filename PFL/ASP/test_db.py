import psycopg
from db_config import DB_SETTINGS

with psycopg.connect(**DB_SETTINGS) as conn:
    print("Connected!", conn.execute("SELECT version()").fetchone()[0])