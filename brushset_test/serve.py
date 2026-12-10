"""Serve the surface treatment simulator and open it in the default browser."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser


ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = 8769


def main():
    handler = partial(SimpleHTTPRequestHandler, directory=str(ROOT))
    try:
        server = ThreadingHTTPServer((HOST, PORT), handler)
    except OSError as exc:
        raise SystemExit(f"Cannot start server on {HOST}:{PORT}: {exc}") from exc

    url = f"http://{HOST}:{PORT}/index.html"
    print(f"Simulator: {url}", flush=True)
    print("Close this window or press Ctrl+C to stop the server.", flush=True)
    webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
