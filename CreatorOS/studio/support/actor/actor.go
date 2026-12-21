package actor

import (
	"context"
)

type Actor struct {
	Type  string
	ID    string
	Label string
}

type contextKey struct{}

func With(ctx context.Context, a Actor) context.Context {
	return context.WithValue(ctx, contextKey{}, a)
}

func From(ctx context.Context) (Actor, bool) {
	a, ok := ctx.Value(contextKey{}).(Actor)
	return a, ok
}
