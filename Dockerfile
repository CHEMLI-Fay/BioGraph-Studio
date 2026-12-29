# Image for the HTTP API. Two stages: dependencies are resolved from uv.lock in a
# build stage, and only the resulting virtual environment reaches the final image.
#
# Debian 13 rather than 12: the same Python, with 33 fewer high-severity findings in the
# packages around it. What is left is perl, which Debian has no fix for and which nothing
# in this image runs; see the security notes in the README.

FROM python:3.12.16-slim-trixie AS build

RUN pip install --no-cache-dir uv==0.13.15
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app

# Dependencies first: this layer is reused as long as the lock file is unchanged.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY README.md ./
COPY src ./src
RUN uv sync --frozen --no-dev --no-editable


FROM python:3.12.16-slim-trixie

RUN useradd --create-home --uid 1000 app
COPY --from=build --chown=app:app /app/.venv /app/.venv
# Where the assistant service keeps its conversations. A named volume mounted here starts
# as a copy of this directory, ownership included, so the non-root user can write to it.
RUN install -d -o app -g app /data
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1
USER app

EXPOSE 8000
# The check starts an interpreter, which needs well over five seconds on a machine
# short of memory. The timings leave room for that instead of reporting a false failure.
HEALTHCHECK --interval=30s --timeout=20s --start-period=30s --retries=5 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=15)"]

CMD ["biograph", "serve", "--host", "0.0.0.0", "--port", "8000"]
