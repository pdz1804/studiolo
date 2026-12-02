"""Alembic environment: migrations are raw SQL, applied on the connection passed in by `migrate`."""

from alembic import context
from sqlalchemy import Connection

# `migrate` hands over an open connection via `config.attributes`; no autogenerate is used.
connection: Connection = context.config.attributes["connection"]
context.configure(connection=connection, target_metadata=None)
with context.begin_transaction():
    context.run_migrations()
