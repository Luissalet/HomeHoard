"""The way in for phones: which addresses lead to the pages of the labels, and which one is printed on them.

HomeHoard answers on loopback. The person can open two doors (see :mod:`hoard_link.phone`): the private network of their
devices, which reaches the whole app over HTTPS from anywhere, and the home network, where a second port serves only the
label pages. Both stay as they were left when the server restarts."""
from __future__ import annotations

import threading
import time
from http.server import BaseHTTPRequestHandler
from typing import Any, Callable, Iterable, Optional
from urllib.parse import urlsplit

from .hoard_link import phone

DEFAULTS = {"phone_home": False, "phone_private": False, "phone_port": 8196, "label_address": "", "label_addresses": []}
FRESH_S = 20.0
KEEP_PRINTED = 12


class PhoneAccess:
    def __init__(self, port: int, read: Callable[[], dict[str, Any]], write: Callable[[dict[str, Any]], None],
                 handler: Callable[[], type[BaseHTTPRequestHandler]], *, extra_hosts: Iterable[str] = (),
                 run: Optional[phone.Runner] = None, listen: str = "0.0.0.0", error: type[Exception] = ValueError):
        self.port, self.read, self.write, self.run, self.listen = port, read, write, run, listen
        self.handler, self.error = handler, error
        self.extra = {h.strip().lower() for h in extra_hosts if h.strip()}
        self.listener: Optional[phone.HomeListener] = None
        self._lock = threading.RLock()
        self._private: tuple[float, dict[str, Any]] = (float("-inf"), {})

    # ------------------------------------------------------------ doors
    def start(self) -> None:
        """At server start: the doors the person had open. The private one may have been closed by hand; it is opened again."""
        cfg = self.read()
        if cfg.get("phone_home"):
            self._open_home(int(cfg.get("phone_port") or DEFAULTS["phone_port"]))
        if cfg.get("phone_private"):
            threading.Thread(target=lambda: self._remember(phone.publish(self.port, run=self.run)), name="homehoard-phone", daemon=True).start()

    def stop(self) -> None:
        if self.listener is not None:
            self.listener.stop()

    def _open_home(self, port: int) -> bool:
        if self.listener is None:
            self.listener = phone.HomeListener(self.handler(), host=self.listen)
        return self.listener.start(port)

    def _remember(self, value: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._private = (time.monotonic(), value)
        return value

    def private(self, fresh: bool = False) -> dict[str, Any]:
        at, value = self._private
        if value and not fresh and time.monotonic() - at < FRESH_S:
            return value
        return self._remember(phone.private_network(self.port, run=self.run))

    # ------------------------------------------------------------ who may ask
    def accepts(self, host: str) -> bool:
        """A ``Host`` other than loopback for the whole app: this machine's name in the private network, or one the person
        allowed in ``HOMEHOARD_ALLOWED_HOSTS``."""
        host = host.lower()
        if host in self.extra or any(e.startswith("*.") and host.endswith(e[1:]) for e in self.extra):
            return True
        if "." not in host or host.replace(".", "").isdigit():
            return False
        now = self.private()
        if host != now.get("name") and time.monotonic() - self._private[0] > 3:
            now = self.private(fresh=True)
        return bool(now.get("published")) and host == now.get("name")

    @staticmethod
    def accepts_home(host: str) -> bool:
        return host.lower() in phone.home_hosts() | {"localhost", "127.0.0.1"}

    # ------------------------------------------------------------ addresses
    def _home(self) -> dict[str, Any]:
        cfg, on = self.read(), self.listener is not None and self.listener.running
        port = self.listener.port if on and self.listener else int(cfg.get("phone_port") or DEFAULTS["phone_port"])
        name, address = phone.home_name(), phone.home_address()
        return {"on": bool(cfg.get("phone_home")), "running": on, "port": port, "url": f"http://{name}:{port}" if on and name else "",
                "address_url": f"http://{address}:{port}" if on and address else "",
                "error": self.listener.error if self.listener is not None and not on else ""}

    def _choose(self, private: dict[str, Any], home: dict[str, Any], fixed: str) -> tuple[str, str]:
        if fixed:
            return fixed, "fixed"
        if private.get("published") and not private.get("public"):
            return private["url"], "private"
        return (home["url"] or home["address_url"], "home") if home["running"] else ("", "")

    def base(self) -> str:
        return self._choose(self.private(), self._home(), str(self.read().get("label_address") or ""))[0]

    def status(self, fresh: bool = False) -> dict[str, Any]:
        cfg = self.read()
        private, home = self.private(fresh), self._home()
        fixed = str(cfg.get("label_address") or "")
        address, source = self._choose(private, home, fixed)
        live = {u for u in (private.get("url") if private.get("published") else "", home["url"], home["address_url"], fixed) if u}
        printed = [u for u in cfg.get("label_addresses") or [] if isinstance(u, str)]
        return {"address": address, "source": source, "private": {**private, "on": bool(cfg.get("phone_private"))}, "home": home, "fixed": fixed,
                "printed": printed, "lost": [u for u in printed if u not in live]}

    def printed(self) -> None:
        """Labels went out with the present address: if it stops leading here, :meth:`status` says so in ``lost``."""
        with self._lock:
            address, known = self.base(), list(self.read().get("label_addresses") or [])
            if address and address not in known:
                self.write({"label_addresses": [*known, address][-KEEP_PRINTED:]})

    def change(self, *, home: Optional[bool] = None, private: Optional[bool] = None, port: Optional[int] = None, address: Optional[str] = None) -> dict[str, Any]:
        problem: dict[str, Any] = {}
        if address is not None:
            address = str(address).strip().rstrip("/")
            parts = urlsplit(address)
            if address and (parts.scheme not in ("http", "https") or not parts.hostname or parts.query or parts.fragment or parts.username):
                raise self.error("invalid", "La dirección empieza por http:// o https://.")
            self.write({"label_address": address})
        if port is not None:
            if isinstance(port, bool) or not isinstance(port, int) or not 1024 <= port <= 65535 or port == self.port:
                raise self.error("invalid", "El puerto va de 1024 a 65535 y no puede ser el de la app.")
            self.write({"phone_port": port})
            if self.listener is not None and self.listener.running and home is None:
                home = True
        if home is not None:
            if home:
                self._open_home(int(self.read().get("phone_port") or DEFAULTS["phone_port"]))
            elif self.listener is not None:
                self.listener.stop()
            self.write({"phone_home": bool(home)})
        if private is not None:
            now = self._remember((phone.publish if private else phone.withdraw)(self.port, run=self.run))
            problem = {k: now[k] for k in ("error", "enable_url") if now.get(k)}
            self.write({"phone_private": bool(private and now.get("published"))})
        out = self.status()
        out["private"].update(problem)
        return out
