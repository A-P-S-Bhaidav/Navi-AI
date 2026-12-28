# Cloud Backend Container for Navi AI (compatible with Render Free Tier & Hugging Face Spaces Free Docker)
FROM mcr.microsoft.com/playwright:v1.51.1-noble

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=7860
EXPOSE 7860

CMD ["npm", "run", "start:cloud"]
