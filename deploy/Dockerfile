# Build from the repository root:
#   docker build -f deploy/Dockerfile --build-arg VERSION=1.0.0 -t admingate .
# Both build stages run natively and cross-compile, so multi-arch builds need no emulation.
FROM --platform=$BUILDPLATFORM oven/bun:1 AS portal
WORKDIR /src
COPY package.json bun.lock ./
COPY portal/package.json ./portal/
COPY examples/orders-web/package.json ./examples/orders-web/
RUN bun install --frozen-lockfile
COPY portal ./portal
RUN bun run build

FROM --platform=$BUILDPLATFORM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY server ./server
COPY --from=portal /src/server/web/dist ./server/web/dist
ARG VERSION=dev TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /admingate ./server

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /admingate /usr/local/bin/admingate
EXPOSE 8080
ENTRYPOINT ["admingate"]
CMD ["serve"]
