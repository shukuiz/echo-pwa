#!/bin/sh
set -eu
cd "$(dirname "$0")"

export https_proxy="${EVENTIDE_PROXY:-http://127.0.0.1:7890}"; export http_proxy="$https_proxy"; unset ALL_PROXY all_proxy
python3 -m venv .venv
.venv/bin/pip install 'git+https://github.com/chuli1122/Eventide.git'
