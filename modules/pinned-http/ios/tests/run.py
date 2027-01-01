"""Compiles the pinned connection of iOS on a Mac and tries it against two
HTTPS servers: one with a valid certificate and one with an expired one.

On GitHub it also pauses the service of macOS that evaluates certificates, to
see that a request still ends in time. It leaves that service alone elsewhere.
"""

import hashlib
import os
import signal
import ssl
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent

# Identities made for this test only; nothing else trusts or uses them.
NODE = """-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgZZx2bTGeY3unvUic
ZYVQvo31xEwEgjAZMRdq3cS9oSKhRANCAATnJu7XebQBM/3OJxrXTX/UXUd+fE/J
PyZ1gbJL31XVU8UEaCZrjLtr2wcsvNcPk3J1RXmDHX4GIDfSiIYWdBKc
-----END PRIVATE KEY-----
-----BEGIN CERTIFICATE-----
MIIBkDCCATagAwIBAgIUF6uRO3gNJ0Jx78wQ4R9BbOfFMxMwCgYIKoZIzj0EAwIw
IjEgMB4GA1UEAwwXbGl0dGxlLW1vbmtleS10ZXN0LW5vZGUwIBcNMjAwMTAxMDAw
MDAwWhgPMjEyMDAxMDEwMDAwMDBaMCIxIDAeBgNVBAMMF2xpdHRsZS1tb25rZXkt
dGVzdC1ub2RlMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE5ybu13m0ATP9zica
101/1F1HfnxPyT8mdYGyS99V1VPFBGgma4y7a9sHLLzXD5NydUV5gx1+BiA30oiG
FnQSnKNIMEYwHQYDVR0OBBYEFDXqbJWYKQwKXzI+4rBsxQveKr7DMA8GA1UdEwEB
/wQFMAMBAf8wFAYDVR0RBA0wC4IJbm9kZS50ZXN0MAoGCCqGSM49BAMCA0gAMEUC
IQDcsejB4FjOh3b7ZX6GQmwnVVMmn0LSMzgknqINaXWg8wIgCUKQ8yNosNZGqvD0
J0ieUf/PpiGVrWqyaQ/rU/JrBgI=
-----END CERTIFICATE-----
"""
EXPIRED = """-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgXV826jlb0y+FoVB1
lOhxLLvskWzcqduY8e7b+OzHzpmhRANCAAQThdawp4FadBFyhg6cCdU3EF3FWC2M
K26HdcCBbmX0K3GTMk1sQaUxmTIbu06KFW3Ddx1SE2Gz9lXIrsm768Bs
-----END PRIVATE KEY-----
-----BEGIN CERTIFICATE-----
MIIBlzCCAT2gAwIBAgIUE9c5d3YGoGwIe29z8GxZWqiZpjswCgYIKoZIzj0EAwIw
JTEjMCEGA1UEAwwabGl0dGxlLW1vbmtleS10ZXN0LWV4cGlyZWQwHhcNMjAwMTAx
MDAwMDAwWhcNMjEwMTAxMDAwMDAwWjAlMSMwIQYDVQQDDBpsaXR0bGUtbW9ua2V5
LXRlc3QtZXhwaXJlZDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABBOF1rCngVp0
EXKGDpwJ1TcQXcVYLYwrbod1wIFuZfQrcZMyTWxBpTGZMhu7TooVbcN3HVITYbP2
VciuybvrwGyjSzBJMB0GA1UdDgQWBBT9sji+SQXNhGbnASFYTRAtg5464DAPBgNV
HRMBAf8EBTADAQH/MBcGA1UdEQQQMA6CDGV4cGlyZWQudGVzdDAKBggqhkjOPQQD
AgNIADBFAiB2k9sCqkOx7jgmkI9ISLwl1nZ+L/r5RU77IfzLG6JlVAIhAPerkL98
yWto2CLe32LkyvJOoP8GQqY18ecvjzfqlRaw
-----END CERTIFICATE-----
"""

requests = []


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def answer(self, status, body=b"", headers=()):
        self.send_response(status)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        body = self.rfile.read(int(self.headers.get("content-length", 0))).decode()
        if self.path == "/count":
            return self.answer(200, str(len(requests)).encode())
        requests.append(self.path)
        if self.path == "/refuse":
            return self.answer(401, b'{"message":"Remote device is revoked"}')
        if self.path == "/redirect":
            return self.answer(302, headers=[("location", "/echo")])
        if self.path == "/large":
            return self.answer(200, b"x" * 5_000_000)
        if self.path == "/chunked":
            self.send_response(200)
            self.send_header("transfer-encoding", "chunked")
            self.end_headers()
            self.wfile.write(b"4\r\none \r\n3;note=x\r\ntwo\r\n0\r\n\r\n")
            return None
        if self.path == "/cut":
            self.send_response(200)
            self.send_header("content-length", "100")
            self.end_headers()
            self.wfile.write(b"only this")
            self.close_connection = True
            return None
        text = f"{self.command} {self.path} {self.headers.get('x-test')} {body}"
        return self.answer(200, text.encode())

    do_POST = do_GET


def serve(identity, folder):
    file = Path(folder) / "identity.pem"
    file.write_text(identity)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(file)
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    certificate = ssl.PEM_cert_to_DER_cert(identity[identity.index("-----BEGIN CERTIFICATE") :])
    return f"https://127.0.0.1:{server.server_port}", hashlib.sha256(certificate).hexdigest()


def certificate_service():
    """The processes of this user that evaluate certificates."""
    found = subprocess.run(["pgrep", "-U", str(os.getuid()), "-x", "trustd"], capture_output=True, text=True)
    return found.stdout.split()


def main():
    with tempfile.TemporaryDirectory() as folder:
        node_url, node_pin = serve(NODE, folder)
        expired_url, expired_pin = serve(EXPIRED, folder)
        # An older system can not read the dates of a certificate itself. The copy
        # with an unreachable version takes the way of such a system.
        exchange = (HERE.parent / "PinnedExchange.swift").read_text()
        older = exchange.replace("macOS 15.0", "macOS 99.0")
        if older == exchange:
            sys.exit("PinnedExchange.swift does not name macOS 15.0 any more.")
        addresses = {
            "NODE_URL": node_url,
            "NODE_PIN": node_pin,
            "EXPIRED_URL": expired_url,
            "EXPIRED_PIN": expired_pin,
        }
        service = certificate_service() if os.environ.get("GITHUB_ACTIONS") else []
        results = []
        for name, source in {"this system": exchange, "older systems": older}.items():
            own = Path(folder) / name.replace(" ", "-")
            own.mkdir()
            (own / "PinnedExchange.swift").write_text(source)
            sources = [HERE.parent / "HttpAnswer.swift", own / "PinnedExchange.swift", HERE / "PinnedExchangeTest.swift"]
            program = own / "test"
            subprocess.run(
                ["swiftc", "-swift-version", "5", "-parse-as-library", "-o", program, *sources], check=True
            )
            print(f"The way of {name}:", flush=True)
            environment = {**os.environ, **addresses, "TRUSTD": " ".join(service)}
            if source is exchange:
                environment["READS_DATES"] = "yes"
            try:
                results.append(subprocess.run([program], env=environment, timeout=120).returncode)
            finally:
                for process in service:
                    os.kill(int(process), signal.SIGCONT)
        return max(map(abs, results))


if __name__ == "__main__":
    sys.exit(main())
