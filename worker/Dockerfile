# Decor Vault Python worker container (optional `--profile worker-container`).
# Native Windows worker via scripts/bootstrap-rdp.ps1 is the default because
# MEmu owns the interactive desktop; this image is for host-ADB setups where
# the emulator's ADB port is reachable from Docker Desktop.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends adb \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app/worker

COPY worker/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY worker/ ./
RUN mkdir -p /app/worker/logs

CMD ["python", "main.py"]
