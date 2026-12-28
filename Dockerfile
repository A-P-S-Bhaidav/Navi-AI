# Cloud Backend Container for Navi AI (optimized for Hugging Face Spaces Free 16GB Docker & non-root UID 1000)
FROM mcr.microsoft.com/playwright:v1.51.1-noble

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY . .
RUN npm run build && chmod -R a+rwX /app

ENV NODE_ENV=production
ENV HOME=/tmp
ENV PORT=7860
EXPOSE 7860

USER 1000

CMD ["npm", "run", "start:cloud"]
