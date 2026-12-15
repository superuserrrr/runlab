FROM node:22-bookworm-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ .
RUN npm run build

FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app/backend \
    RUNLAB_DB=/data/runlab.sqlite3 RUNLAB_FRONTEND=/app/frontend/dist
WORKDIR /app
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && groupadd --system --gid 10001 runlab \
    && useradd --system --uid 10001 --gid runlab --no-create-home runlab \
    && install -d -o runlab -g runlab -m 0700 /data
COPY --chown=10001:10001 backend/runlab/ ./backend/runlab/
COPY --from=frontend --chown=10001:10001 /build/dist ./frontend/dist
USER 10001:10001
EXPOSE 3000
CMD ["uvicorn", "runlab.main:app", "--host", "0.0.0.0", "--port", "3000"]
