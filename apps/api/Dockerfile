# apps/api/Dockerfile
# Python 3.11 slim image for VyaparVoice FastAPI backend
FROM python:3.11-slim

# Prevent Python from writing .pyc files and enable unbuffered logging
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    SQLITE_DB_PATH=/data/vyaparvoice.db

# Install curl for HEALTHCHECK and build utilities if needed
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Set up non-root app user and group
RUN groupadd -r vyapar && useradd -r -g vyapar -u 1000 -d /app -s /sbin/nologin vyapar

WORKDIR /app

# Ensure persistent data directory exists with correct ownership
RUN mkdir -p /data /app && chown -R vyapar:vyapar /data /app

# Copy dependency definition and install
COPY --chown=vyapar:vyapar apps/api/pyproject.toml /app/pyproject.toml
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir .

# Copy application source code
COPY --chown=vyapar:vyapar apps/api /app/apps/api

# Switch to non-root user
USER vyapar

# Expose FastAPI backend port
EXPOSE 8000

# Healthcheck validating the FastAPI health endpoint
HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:8000/health || exit 1

# Start Uvicorn ASGI server
CMD ["uvicorn", "apps.api.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
