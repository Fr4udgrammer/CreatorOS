package factories

import (
	"uuid"

	"go.laravel.com/factory"

	"app/models"
)

var DefaultTenantID = uuid.MustParse("00000000-0000-0000-0000-000000000001")

var Tenant = factory.New(func(fake *factory.Faker) models.Tenant {
	return models.Tenant{
		ID:        uuid.NewV7(),
		Name:      fake.Word() + " Workspace",
		Slug:      fake.Unique().Word() + "-" + uuid.NewV4().String()[:8],
		CreatedAt: fake.Now(),
	}
})

var User = factory.New(func(fake *factory.Faker) models.User {
	now := fake.Now()
	return models.User{
		ID:        uuid.NewV7(),
		TenantID:  DefaultTenantID,
		Email:     fake.Unique().Email(),
		FullName:  fake.Name(),
		Password:  fake.Password(),
		Role:      models.RoleEditor,
		IsActive:  true,
		CreatedAt: now,
		UpdatedAt: now,
	}
})

func Admin(_ *factory.Faker, u *models.User) {
	u.Role = models.RoleAdmin
}

func Reviewer(_ *factory.Faker, u *models.User) {
	u.Role = models.RoleReviewer
}

func Inactive(_ *factory.Faker, u *models.User) {
	u.IsActive = false
}

var Channel = factory.New(func(fake *factory.Faker) models.Channel {
	now := fake.Now()
	return models.Channel{
		ID:         uuid.NewV7(),
		TenantID:   DefaultTenantID,
		Name:       fake.Word() + " Channel",
		Language:   "en",
		Niche:      "Technology and science explainers",
		Audience:   "Curious English-speaking adults",
		StyleGuide: "",
		CreatedAt:  now,
		UpdatedAt:  now,
	}
})
