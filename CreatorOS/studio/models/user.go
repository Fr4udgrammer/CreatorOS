package models

import (
	"context"
	"strings"
	"time"
	"uuid"

	"go.laravel.com/auth"
	"go.laravel.com/db"
	"go.laravel.com/model"
)

type Role string

const (
	RoleAdmin    Role = "admin"
	RoleEditor   Role = "editor"
	RoleReviewer Role = "reviewer"
)

type Tenant struct {
	ID        uuid.UUID `json:"id"`
	Name      string    `json:"name"`
	Slug      string    `json:"slug"`
	CreatedAt time.Time `json:"created_at" db:",default"`
}

type User struct {
	ID            uuid.UUID  `json:"id"`
	TenantID      uuid.UUID  `json:"tenant_id"`
	Email         string     `json:"email"`
	FullName      string     `json:"full_name"`
	Password      string     `json:"-"`
	PasswordHash  string     `json:"-" db:"password_hash,default"`
	RememberToken *string    `json:"-"`
	Role          Role       `json:"role"`
	IsActive      bool       `json:"is_active" db:",default"`
	LastLoginAt   *time.Time `json:"last_login_at"`
	CreatedAt     time.Time  `json:"created_at" db:",default"`
	UpdatedAt     time.Time  `json:"updated_at" db:",default"`
}

func (u User) AuthIdentifier() string {
	return u.ID.String()
}

func (u User) AuthPassword() string {
	return u.Password
}

func (u User) AuthRememberToken() string {
	if u.RememberToken == nil {
		return ""
	}
	return *u.RememberToken
}

func (u User) IsAdmin() bool {
	return u.Role == RoleAdmin
}

func (u User) CanEditContent() bool {
	return u.Role == RoleAdmin || u.Role == RoleEditor
}

func (u User) CanReview() bool {
	return u.Role == RoleAdmin || u.Role == RoleEditor || u.Role == RoleReviewer
}

func CurrentUser(ctx context.Context) *User {
	return auth.User[User](ctx)
}

type Users struct {
	auth.ModelUsers[User]
}

func (Users) Find(ctx context.Context, id string) (*User, error) {
	parsed, err := uuid.Parse(id)
	if err != nil {
		return nil, nil
	}
	user, err := model.Query[User]().
		WhereEq("id", parsed).
		WhereEq("is_active", true).
		First(ctx)
	return auth.Found(&user, err)
}

func (Users) FindForLogin(ctx context.Context, email string) (*User, error) {
	user, err := model.Query[User]().
		WhereRaw("lower(email) = ?", strings.ToLower(strings.TrimSpace(email))).
		WhereEq("is_active", true).
		OrderBy("created_at").
		First(ctx)
	return auth.Found(&user, err)
}

func (Users) UpdatePassword(ctx context.Context, user *User, hash string) error {
	return model.Update(ctx, user, db.Values{"password": hash, "password_hash": ""})
}

type APIKey struct {
	ID              uuid.UUID  `json:"id"`
	TenantID        uuid.UUID  `json:"tenant_id"`
	CreatedByUserID *uuid.UUID `json:"created_by_user_id"`
	Name            string     `json:"name"`
	KeyPrefix       string     `json:"key_prefix"`
	KeyHash         string     `json:"-"`
	Role            Role       `json:"role"`
	LastUsedAt      *time.Time `json:"last_used_at"`
	ExpiresAt       *time.Time `json:"expires_at"`
	RevokedAt       *time.Time `json:"revoked_at"`
	CreatedAt       time.Time  `json:"created_at" db:",default"`
}

func (APIKey) TableName() string {
	return "api_keys"
}

func RequireAdmin() auth.Ability[User] {
	return func(_ context.Context, u *User) error {
		return auth.Allow(u.IsAdmin())
	}
}

func RequireEditor() auth.Ability[User] {
	return func(_ context.Context, u *User) error {
		return auth.Allow(u.CanEditContent())
	}
}

func RequireReviewer() auth.Ability[User] {
	return func(_ context.Context, u *User) error {
		return auth.Allow(u.CanReview())
	}
}
