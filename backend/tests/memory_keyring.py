"""An in-memory keyring so no test (and no test server) ever touches the real OS keychain."""

import keyring
from keyring.backend import KeyringBackend
from keyring.errors import PasswordDeleteError


class MemoryKeyring(KeyringBackend):
    """Keeps secrets in a dict for the life of the process."""

    priority = 1  # type: ignore[assignment]  # keyring declares a read-only property

    def __init__(self) -> None:
        """Start empty."""
        super().__init__()
        self.items: dict[tuple[str, str], str] = {}

    def get_password(self, service: str, username: str) -> str | None:
        """Return the stored secret."""
        return self.items.get((service, username))

    def set_password(self, service: str, username: str, password: str) -> None:
        """Store a secret."""
        self.items[(service, username)] = password

    def delete_password(self, service: str, username: str) -> None:
        """Remove a secret."""
        if (service, username) not in self.items:
            raise PasswordDeleteError("not found")
        del self.items[(service, username)]


def install_memory_keyring() -> MemoryKeyring:
    """Make the in-memory backend the process-wide keyring and return it."""
    backend = MemoryKeyring()
    keyring.set_keyring(backend)
    return backend
