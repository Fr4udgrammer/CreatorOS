package webhooks

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"uuid"

	"go.laravel.com/crypt"
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/httpclient"
	"go.laravel.com/model"

	"app/models"
	"app/services"
	"app/support/ssrf"
)

func SignPayload(secret string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func VerifySignature(secret string, body []byte, signatureHeader string) bool {
	cleanSecret := strings.TrimSpace(secret)
	if cleanSecret == "" {
		return false
	}
	sig := strings.TrimSpace(signatureHeader)
	if sig == "" {
		return false
	}
	expected := SignPayload(cleanSecret, body)
	return hmac.Equal([]byte(expected), []byte(sig))
}

func ResolveChannelSecret(ctx context.Context, binding models.ChannelYouTubeBinding) string {
	if binding.EncryptedWebhookSecret != "" {
		if dec, err := crypt.DecryptString(ctx, binding.EncryptedWebhookSecret); err == nil && strings.TrimSpace(dec) != "" {
			return strings.TrimSpace(dec)
		}
	}
	if svc := services.From(ctx); svc != nil {
		return svc.Settings.N8NWebhookSecret
	}
	return ""
}

// Dispatch posts an event JSON payload to targetURL, signs it if a secret is set, and logs the delivery.
func Dispatch(
	ctx context.Context,
	tenantID uuid.UUID,
	channelID *uuid.UUID,
	eventName string,
	targetURL string,
	secret string,
	payload map[string]any,
) (models.WebhookDelivery, error) {
	cleanURL, err := ssrf.ValidateProviderBaseURL(targetURL)
	if err != nil || cleanURL == "" {
		if err == nil {
			err = fmt.Errorf("webhook target URL is empty")
		}
		return models.WebhookDelivery{}, err
	}

	now := date.Now(ctx)
	deliveryID := uuid.NewV7()
	envelope := map[string]any{
		"delivery_id": deliveryID.String(),
		"event":       eventName,
		"tenant_id":   tenantID.String(),
		"timestamp":   now.UTC().Format(time.RFC3339),
		"data":        payload,
	}
	if channelID != nil {
		envelope["channel_id"] = channelID.String()
	}

	rawBody, err := json.Marshal(envelope)
	if err != nil {
		return models.WebhookDelivery{}, err
	}

	delivery := models.WebhookDelivery{
		ID:        deliveryID,
		TenantID:  tenantID,
		ChannelID: channelID,
		EventName: eventName,
		TargetURL: cleanURL,
		Payload:   db.NewJSON(envelope),
		Status:    "pending",
		Attempts:  1,
		CreatedAt: now,
	}
	_ = model.Create(ctx, &delivery)

	client := httpclient.Timeout(20*time.Second).
		AcceptJSON().
		Body(rawBody, "application/json").
		Header("X-CreatorOS-Event", eventName).
		Header("X-CreatorOS-Delivery-Id", deliveryID.String())
	if strings.TrimSpace(secret) != "" {
		client = client.Header("X-CreatorOS-Signature", SignPayload(secret, rawBody))
	}

	res, postErr := client.Post(ctx, cleanURL)
	finishedAt := date.Now(ctx)
	if postErr != nil {
		msg := truncateStr(postErr.Error(), 1000)
		_, _ = model.Query[models.WebhookDelivery]().WhereEq("id", deliveryID).Update(ctx, db.Values{
			"status":        "failed",
			"error_message": msg,
		})
		delivery.Status = "failed"
		delivery.ErrorMessage = &msg
		return delivery, postErr
	}

	respBody := truncateStr(string(res.Body), 1000)
	statusCode := res.Status
	if statusCode >= 400 {
		msg := fmt.Sprintf("Webhook returned HTTP %d: %s", statusCode, respBody)
		_, _ = model.Query[models.WebhookDelivery]().WhereEq("id", deliveryID).Update(ctx, db.Values{
			"status":          "failed",
			"response_status": statusCode,
			"response_body":   respBody,
			"error_message":   msg,
		})
		delivery.Status = "failed"
		delivery.ResponseStatus = &statusCode
		delivery.ResponseBody = &respBody
		delivery.ErrorMessage = &msg
		return delivery, fmt.Errorf("%s", msg)
	}

	_, _ = model.Query[models.WebhookDelivery]().WhereEq("id", deliveryID).Update(ctx, db.Values{
		"status":          "succeeded",
		"response_status": statusCode,
		"response_body":   respBody,
		"delivered_at":    finishedAt,
	})
	delivery.Status = "succeeded"
	delivery.ResponseStatus = &statusCode
	delivery.ResponseBody = &respBody
	delivery.DeliveredAt = &finishedAt
	return delivery, nil
}

// EmitChannelEvent fires a non-blocking lifecycle webhook when a channel has n8n_event_webhook_url configured.
func EmitChannelEvent(ctx context.Context, tenantID, channelID uuid.UUID, eventName string, data map[string]any) {
	binding, err := model.Query[models.ChannelYouTubeBinding]().
		WhereEq("tenant_id", tenantID).
		WhereEq("channel_id", channelID).
		First(ctx)
	if err != nil || strings.TrimSpace(binding.N8NEventWebhookURL) == "" {
		return
	}
	secret := ResolveChannelSecret(ctx, binding)
	chID := channelID
	_, _ = Dispatch(ctx, tenantID, &chID, eventName, binding.N8NEventWebhookURL, secret, data)
}

func truncateStr(s string, maxLen int) string {
	s = strings.TrimSpace(s)
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen]
}
