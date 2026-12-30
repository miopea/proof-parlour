FROM node:24-bookworm
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
WORKDIR /opt/proofparlour
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund \
    && node node_modules/playwright/cli.js install --with-deps chromium firefox webkit --no-shell \
    && mkdir /data && chown node:node /data
COPY *.ts studio.html ./
COPY workers/browser-runtime.mjs ./workers/
COPY extension/assets/percy-*.svg ./extension/assets/
USER node
ENV PROOF_DB=/data/campaign.sqlite PROOF_EVIDENCE_DIR=/data/evidence
ENTRYPOINT ["node","work.ts"]
CMD ["history"]
