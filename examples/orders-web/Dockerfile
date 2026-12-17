FROM oven/bun:1 AS build
WORKDIR /src
COPY . .
RUN bun install && bun run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /srv/app/orders
