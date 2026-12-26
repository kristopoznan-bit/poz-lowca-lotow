#!/usr/bin/env python3
"""Launch POZ Łowca Lotów web app locally."""

import os
import uvicorn


def main() -> None:
    host = os.environ.get("POZ_HOST", "0.0.0.0")
    port = int(os.environ.get("POZ_PORT", "8765"))
    uvicorn.run("backend.app:app", host=host, port=port, reload=False)


if __name__ == "__main__":
    main()
