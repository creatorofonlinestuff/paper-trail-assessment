"""Local development server: python -m ai_backend.dev_server (from the python/ dir)."""

from __future__ import annotations

import os
from http.server import ThreadingHTTPServer

from .http_handler import AiIntegrationsHandler
from .service import build_default_service


def main() -> None:
    port = int(os.environ.get("PORT", "8787"))
    AiIntegrationsHandler.service = build_default_service()
    server = ThreadingHTTPServer(("127.0.0.1", port), AiIntegrationsHandler)
    print(f"Papertrail AI integrations listening on http://127.0.0.1:{port}/")
    print("Endpoints: /health /review /requests /requests/{id} /stats")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
