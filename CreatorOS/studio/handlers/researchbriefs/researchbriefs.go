package researchbriefs

import (
	"net/http"
	"uuid"

	"go.laravel.com/auth"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
	"app/support/audit"
)

type VerifyInput struct {
	FactCheckStatus models.FactCheckStatus `json:"fact_check_status"`
}

func (f *VerifyInput) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.FactCheckStatus, rule.Required, rule.In(
			models.FactCheckNeedsVerification,
			models.FactCheckVerified,
			models.FactCheckFlagged,
		)),
	)
}

func Update(r *web.Request) *web.Response {
	if _, err := updateVerification(r); err != nil {
		return web.Fail(err)
	}
	inertia.Flash(r, "status", "Fact-check status updated.")
	return web.Back()
}

func UpdateAPI(r *web.Request) *web.Response {
	brief, err := updateVerification(r)
	if err != nil {
		return web.Fail(err)
	}
	return web.JSON(map[string]any{"research_brief": brief})
}

func updateVerification(r *web.Request) (models.ResearchBrief, error) {
	if err := auth.Authorize(r, models.RequireReviewer()); err != nil {
		return models.ResearchBrief{}, err
	}
	briefID, err := uuid.Parse(r.PathValue("brief"))
	if err != nil {
		return models.ResearchBrief{}, &web.Error{Status: http.StatusNotFound, Message: "Research brief not found"}
	}
	form, err := r.Validate[VerifyInput]()
	if err != nil {
		return models.ResearchBrief{}, err
	}

	user := models.CurrentUser(r)
	brief, err := model.Query[models.ResearchBrief]().
		WhereEq("id", briefID).
		WhereEq("tenant_id", user.TenantID).
		First(r)
	if err != nil {
		if db.IsNotFound(err) {
			return models.ResearchBrief{}, &web.Error{Status: http.StatusNotFound, Message: "Research brief not found"}
		}
		return models.ResearchBrief{}, err
	}

	act := audit.ActorFromContext(r, user)
	values := db.Values{"fact_check_status": form.FactCheckStatus}
	if form.FactCheckStatus == models.FactCheckNeedsVerification {
		values["verified_by"] = nil
		values["verified_at"] = nil
	} else {
		values["verified_by"] = act.Label
		values["verified_at"] = date.Now(r)
	}

	if err := model.Update(r, &brief, values); err != nil {
		return models.ResearchBrief{}, err
	}
	updated, err := model.Query[models.ResearchBrief]().WhereEq("id", briefID).WhereEq("tenant_id", user.TenantID).First(r)
	if err != nil {
		return models.ResearchBrief{}, err
	}

	entType := "research_brief"
	entID := briefID.String()
	_ = audit.Record(r, audit.Entry{
		TenantID:   user.TenantID,
		ActorType:  act.Type,
		ActorID:    &act.ID,
		ActorLabel: act.Label,
		Action:     "research.fact_check_updated",
		EntityType: &entType,
		EntityID:   &entID,
		Metadata:   map[string]any{"fact_check_status": form.FactCheckStatus},
		IPAddress:  audit.PtrString(r.IP()),
		RequestID:  audit.PtrString(r.Header.Get("X-Request-ID")),
	})
	return updated, nil
}
