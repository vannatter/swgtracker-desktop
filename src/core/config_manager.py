"""
Configuration manager for the application
"""
from __future__ import annotations

import copy
import json
import os
import threading
import logging
from pathlib import Path
from typing import Dict, Any

logger = logging.getLogger(__name__)


class ConfigManager:
    """Manage application configuration"""

    DEFAULT_CONFIG = {
        "mail_paths": [],
        "api_key": "",
        "start_with_windows": False,
        "minimize_to_tray": True,
        "show_notifications": True,
        "auto_start_monitoring": False,
        "alert_poll_interval": 300,
        "bundles_enabled": "auto",   # auto = on when packaged, off from source
        "bundle_manifest_url": "",   # blank = swgtracker.com default
        "alerts": [],
        "pinned_schematics": [],
        "pinned_resources": [],
        "server": "",                # game server slug; "" = SWG Restoration (swgtracker.com)
    }

    # Multi-server (2026-12): every setting belongs to the game server the app is on
    # (Dustin: settings, characters, mail folders, saved stuff — all of it), except
    # these: the account (one key works on every server) and how the app itself runs
    # on this machine. Another server's settings live in server_data[<slug>] and start
    # from the defaults; Restoration ("") keeps everything at the top level exactly as
    # before, so older app versions read the same config.json. beta_updates is per
    # server on purpose: swgtracker.com keeps it per server too (user_ui_prefs).
    GLOBAL_KEYS = frozenset({
        "api_key", "server", "server_data", "window_geom",
        "bundles_enabled", "bundle_manifest_url",
        "dev_mode", "dev_fake_version", "deploy_token",
        "start_with_windows", "minimize_to_tray", "tour_seen",
    })

    def __init__(self, config_file: str = "config.json"):
        self.config_file = Path(config_file)
        self.config: Dict[str, Any] = {}
        self.load()

    def load(self) -> bool:
        try:
            if self.config_file.exists():
                with open(self.config_file, 'r') as f:
                    loaded_config = json.load(f)
                self.config = {**self.DEFAULT_CONFIG, **loaded_config}
                self._migrate_mail_path()
                logger.info(f"Configuration loaded from {self.config_file}")
                return True
            else:
                logger.info("No config file found, using defaults")
                self.config = self.DEFAULT_CONFIG.copy()
                return False
        except json.JSONDecodeError as e:
            logger.error(f"Invalid JSON in config file: {e}")
            self.config = self.DEFAULT_CONFIG.copy()
            return False
        except Exception as e:
            logger.error(f"Error loading config: {e}")
            self.config = self.DEFAULT_CONFIG.copy()
            return False

    def save(self) -> bool:
        try:
            # write-then-rename: a process killed mid-save (the installer stops a
            # running app) must never leave a half-written config.json behind
            tmp = f"{self.config_file}.{os.getpid()}.{threading.get_ident()}.tmp"  # per writer: timer threads save too
            with open(tmp, 'w') as f:
                json.dump(self.config, f, indent=4)
            os.replace(tmp, self.config_file)
            logger.info(f"Configuration saved to {self.config_file}")
            return True
        except Exception as e:
            logger.error(f"Error saving config: {e}")
            return False

    @property
    def server(self) -> str:
        return str(self.config.get("server") or "")

    def _scope(self, key: str) -> str:
        """The server whose own copy holds this key, or "" for the top level."""
        s = self.server
        return s if s and key not in self.GLOBAL_KEYS else ""

    def get(self, key: str, default: Any = None) -> Any:
        s = self._scope(key)
        if s:
            mine = (self.config.get("server_data") or {}).get(s, {})
            if key in mine:
                return mine[key]
            # like the top level, which load() fills from DEFAULT_CONFIG
            # (a copy: add_alert etc. append to what they get back)
            return default if default is not None else copy.deepcopy(self.DEFAULT_CONFIG.get(key))
        return self.config.get(key, default)

    def set(self, key: str, value: Any) -> None:
        s = self._scope(key)
        if s:
            data = self.config.setdefault("server_data", {})
            data.setdefault(s, {})[key] = value
            return
        self.config[key] = value

    def get_all(self) -> Dict[str, Any]:
        s = self.server
        if not s:
            cfg = self.config.copy()
            cfg.pop("server_data", None)
            return cfg
        # another server: its own settings over the defaults, plus the global keys
        cfg = copy.deepcopy(self.DEFAULT_CONFIG)
        cfg.update((self.config.get("server_data") or {}).get(s, {}))
        for k in self.GLOBAL_KEYS:
            if k in self.config:
                cfg[k] = self.config[k]
        cfg.pop("server_data", None)
        return cfg

    def validate(self) -> tuple[bool, list[str]]:
        errors = []
        mail_paths = self.get("mail_paths", [])
        if not mail_paths:
            errors.append("At least one mail directory is required")
        else:
            valid_paths = 0
            for i, mail_entry in enumerate(mail_paths):
                if isinstance(mail_entry, dict):
                    path = mail_entry.get("path", "")
                    if path and os.path.exists(path):
                        valid_paths += 1
                    elif path:
                        errors.append(f"Mail path {i+1} does not exist: {path}")
            if valid_paths == 0:
                errors.append("At least one valid mail directory is required")

        if not self.get("api_key"):
            errors.append("API Key is required")

        return len(errors) == 0, errors

    def validate_api_key(self) -> tuple[bool, list[str]]:
        """Validate just the API key is present (for non-mail features)."""
        errors = []
        if not self.get("api_key"):
            errors.append("API Key is required")
        return len(errors) == 0, errors

    # --- Alert management ---

    def get_alerts(self) -> list[dict]:
        return self.get("alerts", [])

    def add_alert(self, alert: dict) -> None:
        alerts = self.get_alerts()
        alerts.append(alert)
        self.set("alerts", alerts)
        self.save()

    def remove_alert(self, index: int) -> None:
        alerts = self.get_alerts()
        if 0 <= index < len(alerts):
            alerts.pop(index)
            self.set("alerts", alerts)
            self.save()

    # --- Pinned resources ---

    def get_pinned_resources(self) -> list[str]:
        return self.get("pinned_resources", [])

    def toggle_pinned_resource(self, resource_id: str) -> bool:
        """Toggle pin state. Returns True if now pinned."""
        pinned = self.get_pinned_resources()
        if resource_id in pinned:
            pinned.remove(resource_id)
            self.set("pinned_resources", pinned)
            self.save()
            return False
        else:
            pinned.append(resource_id)
            self.set("pinned_resources", pinned)
            self.save()
            return True

    # --- Pinned schematics ---

    def get_pinned_schematics(self) -> list[str]:
        return self.get("pinned_schematics", [])

    def toggle_pinned_schematic(self, schematic_id: str) -> bool:
        """Toggle pin state. Returns True if now pinned."""
        pinned = self.get_pinned_schematics()
        if schematic_id in pinned:
            pinned.remove(schematic_id)
            self.set("pinned_schematics", pinned)
            self.save()
            return False
        else:
            pinned.append(schematic_id)
            self.set("pinned_schematics", pinned)
            self.save()
            return True

    # --- Migration ---

    def _migrate_mail_path(self) -> None:
        if "mail_path" in self.config and not self.config.get("mail_paths"):
            old_path = self.config.get("mail_path", "")
            if old_path:
                self.config["mail_paths"] = [{"path": old_path, "label": ""}]
                logger.info("Migrated old mail_path to mail_paths format")
            del self.config["mail_path"]
