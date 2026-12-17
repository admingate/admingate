module orders-api

go 1.22

require github.com/admingate/admingate/sdk/go v0.0.0

// Only inside this repository. In your own project delete this line and run
//   go get github.com/admingate/admingate/sdk/go
replace github.com/admingate/admingate/sdk/go => ../../sdk/go
