# In this repository the build context is the root (see deploy/docker-compose.yml), because the SDK is next door.
FROM golang:1.25-alpine AS build
WORKDIR /src
COPY sdk/go ./sdk/go
COPY examples/orders-api ./examples/orders-api
RUN cd examples/orders-api && CGO_ENABLED=0 go build -trimpath -o /orders-api .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /orders-api /orders-api
EXPOSE 9000
ENTRYPOINT ["/orders-api"]
