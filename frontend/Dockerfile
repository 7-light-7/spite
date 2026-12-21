# Build the static site, then serve it with nginx, which also proxies /api to the backend
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# The unprivileged image runs nginx as a normal user, so it listens on 8080, not 80
FROM nginxinc/nginx-unprivileged:alpine
# Whose X-Forwarded-For to believe; see nginx.conf. Nobody's, unless a deployment says so.
ENV TRUSTED_PROXY=127.0.0.1
# The image fills in ${TRUSTED_PROXY} at startup and writes the result to conf.d/
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
