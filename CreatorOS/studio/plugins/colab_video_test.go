package plugins

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	laravel "go.laravel.com"
	"go.laravel.com/laraveltest"

	"app/models"
)

func TestColabVideoConfigDefaultsAndNormalization(t *testing.T) {
	def := NormalizeColabVideoConfig(nil)
	if def.ModelName != "HunyuanVideo" || def.NumFrames != 25 || def.FPS != 8 || def.NumInferenceSteps != 20 || def.LoopMode != "pingpong" {
		t.Fatalf("unexpected defaults: %+v", def)
	}

	custom := NormalizeColabVideoConfig(map[string]any{
		"model_name":          "Wan2.1",
		"num_frames":          30, // snaps to 29 (4*7 + 1)
		"fps":                 15,
		"num_inference_steps": 30,
		"width":               725, // snaps to 720
		"height":              485, // snaps to 480
		"loop_mode":           "slowmo_loop",
	})
	if custom.NumFrames != 29 {
		t.Fatalf("expected snapped frames 29, got %d", custom.NumFrames)
	}
	if custom.Width != 720 || custom.Height != 480 {
		t.Fatalf("expected snapped dims 720x480, got %dx%d", custom.Width, custom.Height)
	}
	if custom.LoopMode != "slowmo_loop" {
		t.Fatalf("expected slowmo_loop, got %s", custom.LoopMode)
	}

	w, h := ResolveColabDimensions(custom, "vertical")
	if w != 480 || h != 720 {
		t.Fatalf("expected vertical swap 480x720, got %dx%d", w, h)
	}
	sw, sh := ResolveColabDimensions(custom, "square")
	if sw != 480 || sh != 480 {
		t.Fatalf("expected square 480x480, got %dx%d", sw, sh)
	}
}

func TestBuildColabScenePrompt(t *testing.T) {
	prompt := BuildColabScenePrompt("EV Batteries", "cinematic", models.ProductionShot{
		Section:      "Cold Weather Physics",
		VisualBrief:  "Slow tracking shot of snow falling on an electric car charging at dusk",
		NarrationCue: "When temperatures drop, lithium ions slow down.",
	})
	if !strings.Contains(prompt, "snow falling on an electric car") {
		t.Fatalf("expected visual brief in prompt: %s", prompt)
	}
	if !strings.Contains(prompt, "cinematic documentary") {
		t.Fatalf("expected cinematic style hint in prompt: %s", prompt)
	}
}

func TestGenerateColabVideoClipAsyncSubmitPollDownload(t *testing.T) {
	prevInterval := ColabPollInterval
	ColabPollInterval = 10 * time.Millisecond
	t.Cleanup(func() { ColabPollInterval = prevInterval })

	var polls atomic.Int32
	fakeMP4 := append([]byte("\x00\x00\x00\x18ftypmp42"), bytes.Repeat([]byte("A"), 2048)...)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/v1/videos/generations":
			var body ColabClipRequest
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			if body.Prompt == "" || body.NumFrames != 25 {
				http.Error(w, "invalid request payload", http.StatusBadRequest)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusAccepted)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"job_id": "colab-job-1",
				"status": "queued",
				"model":  "HunyuanVideo",
			})
		case r.Method == http.MethodGet && r.URL.Path == "/v1/videos/generations/colab-job-1":
			n := polls.Add(1)
			w.Header().Set("Content-Type", "application/json")
			if n == 1 {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"job_id":      "colab-job-1",
					"status":      "running",
					"step":        10,
					"total_steps": 20,
					"progress":    0.5,
					"model":       "HunyuanVideo",
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"job_id":      "colab-job-1",
				"status":      "succeeded",
				"step":        20,
				"total_steps": 20,
				"progress":    1.0,
				"model":       "HunyuanVideo",
			})
		case r.Method == http.MethodGet && r.URL.Path == "/v1/videos/generations/colab-job-1/download":
			w.Header().Set("Content-Type", "video/mp4")
			_, _ = w.Write(fakeMP4)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	appClient := laraveltest.New(t, laravel.Options{})
	dest := filepath.Join(t.TempDir(), "colab_clips", "scene_1.mp4")
	var progressSeen []int
	res, err := GenerateColabVideoClip(
		appClient.Context(),
		models.Plugin{
			Driver:      models.DriverColabVideo,
			EndpointURL: srv.URL,
		},
		ColabClipRequest{
			Prompt:            "A red sports car driving on a coastal road at sunset",
			Width:             720,
			Height:            480,
			NumFrames:         25,
			FPS:               8,
			NumInferenceSteps: 20,
			GuidanceScale:     6.0,
		},
		dest,
		func(step, total int, status string) {
			progressSeen = append(progressSeen, step)
		},
	)
	if err != nil {
		t.Fatalf("GenerateColabVideoClip failed: %v", err)
	}
	if res.Model != "HunyuanVideo" || res.SizeBytes != int64(len(fakeMP4)) {
		t.Fatalf("unexpected clip result: %+v", res)
	}
	if len(progressSeen) < 2 || progressSeen[0] != 10 || progressSeen[len(progressSeen)-1] != 20 {
		t.Fatalf("expected progress callbacks [10 20], got %v", progressSeen)
	}
	saved, err := os.ReadFile(dest)
	if err != nil {
		t.Fatalf("failed reading saved clip: %v", err)
	}
	if !bytes.Equal(saved, fakeMP4) {
		t.Fatal("saved clip bytes do not match downloaded MP4")
	}
}
