#!/bin/sh
set -eu
cd "$(dirname "$0")"

export https_proxy="${https_proxy:-${HTTPS_PROXY:-${ALL_PROXY:-socks5h://127.0.0.1:7890}}}"
python3 -m venv .venv
.venv/bin/pip install 'git+https://github.com/chuli1122/Eventide.git'
