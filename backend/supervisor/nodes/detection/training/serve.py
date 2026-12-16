"""Start the training dashboard and open it after the server is listening."""

from pathlib import Path
import webbrowser

from werkzeug.serving import make_server

from app import app
from core.common import DATA, RUNS


def main():
    DATA.mkdir(exist_ok=True)
    RUNS.mkdir(exist_ok=True)
    try:
        server = make_server('127.0.0.1', 5055, app, threaded=True)
    except OSError as exc:
        raise SystemExit(f'Cannot start pipeline on 127.0.0.1:5055: {exc}') from exc

    url = 'http://127.0.0.1:5055/'
    print(f'Training dashboard: {url}', flush=True)
    print('Close this window or press Ctrl+C to stop the server.', flush=True)
    webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
