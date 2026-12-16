"""Where Studiolo keeps its files: one data directory, overridable for tests and portability."""

import os
from dataclasses import dataclass
from pathlib import Path

from platformdirs import user_data_dir

HOME_ENV = "STUDIOLO_HOME"


@dataclass(frozen=True)
class StudioloHome:
    """Resolved locations under the data directory."""

    root: Path

    @classmethod
    def resolve(cls, override: Path | None = None) -> "StudioloHome":
        """Pick the data dir: explicit argument, then `STUDIOLO_HOME`, then the OS default."""
        if override is not None:
            return cls(override)
        env = os.environ.get(HOME_ENV)
        if env:
            return cls(Path(env))
        return cls(Path(user_data_dir("studiolo", appauthor=False)))

    @property
    def db_path(self) -> Path:
        """The single SQLite file."""
        return self.root / "studiolo.db"

    @property
    def vault_dir(self) -> Path:
        """Markdown vault root (the source of truth for notes)."""
        return self.root / "vault"

    @property
    def backups_dir(self) -> Path:
        """Database backups taken before migrations or on demand."""
        return self.root / "backups"

    @property
    def attachments_dir(self) -> Path:
        """Files attached to chats, each stored under its generated id."""
        return self.root / "attachments"

    @property
    def token_path(self) -> Path:
        """Per-launch API token, readable only by the current user where the OS allows."""
        return self.root / "session.token"

    def ensure(self) -> None:
        """Create the directory tree."""
        for directory in (self.root, self.vault_dir, self.backups_dir, self.attachments_dir):
            directory.mkdir(parents=True, exist_ok=True)
