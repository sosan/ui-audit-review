# Devcontainer for the UI/technical audit.
#
# Ships: Node 22, Chromium, Lighthouse, axe-core CLI, OpenAI Codex CLI,
# jq and the basics. Chromium runs as the non-root `node` user, so no
# --no-sandbox flag is needed.
#
# Build:
#   docker build -t ui-audit-codex-review .claude/skills/ui-audit-codex-review/devcontainer
# Run:
#   docker run --rm -it --shm-size=1g -v "$PWD":/workspace -w /workspace \
#     -e OPENAI_API_KEY="$OPENAI_API_KEY" ui-audit-codex-review bash

FROM node:22-bookworm

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        chromium \
        chromium-driver \
        ca-certificates \
        curl \
        git \
        jq \
        python3 \
        fonts-liberation \
        fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g lighthouse @axe-core/cli @openai/codex \
    && npm cache clean --force

ENV CHROME_PATH=/usr/bin/chromium
ENV PUPPETEER_SKIP_DOWNLOAD=1

# axe-core's CLI drives Selenium and ships its own ChromeDriver, which lags the
# distro Chromium and then refuses to start. Register the matching Debian driver
# so axe and Lighthouse use the same browser version as the image.
ENV CHROMEDRIVER_PATH=/usr/bin/chromedriver

USER node
WORKDIR /workspace

# Sanity check at build time: the browser, its driver and the reviewer exist and
# report a version. A driver/browser mismatch is caught here, not mid-audit.
RUN /usr/bin/chromium --version \
    && /usr/bin/chromedriver --version \
    && codex --version

CMD ["bash"]
