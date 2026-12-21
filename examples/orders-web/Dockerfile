# In this repository the build context is the root (see deploy/docker-compose.yml), because the Vite plugin is next door.
FROM oven/bun:1 AS build
WORKDIR /src
COPY sdk/vite ./sdk/vite
COPY examples/orders-web ./examples/orders-web
RUN cd examples/orders-web && bun install && bun run build

FROM nginx:1.27-alpine
COPY examples/orders-web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/examples/orders-web/dist /srv/app/orders
