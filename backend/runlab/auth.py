import base64
import hashlib
import os
import secrets
from threading import Lock
from time import monotonic

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, SecretStr

COOKIE = "runlab_session"
SESSION_SECONDS = 12 * 60 * 60
RETRY_SECONDS = 60
MAX_ATTEMPTS = 5


class LocalAccess:
    def __init__(self, password):
        self.enabled = bool(password)
        self.password = hashlib.sha256(password.encode()).digest()
        basic = b"Basic " + base64.b64encode(f"runlab:{password}".encode())
        self.basic = hashlib.sha256(basic).digest()
        self.sessions = {}
        self.attempts = {}
        self.lock = Lock()

    def verify(self, candidate, peer, *, basic=False):
        expected = self.basic if basic else self.password
        provided = hashlib.sha256(candidate.encode()).digest()
        with self.lock:
            now = monotonic()
            self.attempts = {ip: (count, until) for ip, (count, until) in self.attempts.items() if until > now}
            count, until = self.attempts.get(peer, (0, now + RETRY_SECONDS))
            if count >= MAX_ATTEMPTS or (not count and len(self.attempts) >= 1024):
                raise HTTPException(429, "Demasiados intentos. Espera un minuto y vuelve a probar.",
                                    headers={"Retry-After": str(RETRY_SECONDS)})
            valid = secrets.compare_digest(expected, provided)
            if valid:
                self.attempts.pop(peer, None)
            else:
                self.attempts[peer] = (count + 1, until)
            return valid

    def start(self):
        token = secrets.token_urlsafe(32)
        with self.lock:
            now = monotonic()
            self.sessions = {key: expiry for key, expiry in self.sessions.items() if expiry > now}
            if len(self.sessions) >= 128:
                del self.sessions[next(iter(self.sessions))]
            self.sessions[token] = now + SESSION_SECONDS
        return token

    def active(self, token):
        with self.lock:
            return bool(token and self.sessions.get(token, 0) > monotonic())

    def end(self, token):
        with self.lock:
            self.sessions.pop(token, None)


access = LocalAccess(os.getenv("RUNLAB_PASSWORD", ""))
router = APIRouter(prefix="/api/auth")


def has_session(request: Request):
    return access.active(request.cookies.get(COOKIE))


def peer(request: Request):
    return request.client.host if request.client else ""


class Credentials(BaseModel):
    password: SecretStr


@router.get("")
def session(request: Request):
    return {"enabled": access.enabled, "authenticated": not access.enabled or has_session(request)}


@router.post("/login")
def login(credentials: Credentials, request: Request, response: Response):
    if access.enabled:
        if not access.verify(credentials.password.get_secret_value(), peer(request)):
            raise HTTPException(401, "La contraseña no es correcta.")
        access.end(request.cookies.get(COOKIE))
        response.set_cookie(COOKIE, access.start(), httponly=True, samesite="strict",
                            secure=request.url.scheme == "https", max_age=SESSION_SECONDS)
    return {"enabled": access.enabled, "authenticated": True}


@router.post("/logout")
def logout(request: Request, response: Response):
    access.end(request.cookies.get(COOKIE))
    response.delete_cookie(COOKIE, httponly=True, samesite="strict", secure=request.url.scheme == "https")
    return {"enabled": access.enabled, "authenticated": not access.enabled}
