"""Studiolo: a local-first private study (Library + Board + agents)."""

import warnings

# A library looks for optional proxy support and warns when it is missing. Studiolo does not use it.
warnings.filterwarnings("ignore", message="SOCKS support in urllib3")

__version__ = "0.11.0"
