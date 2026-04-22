// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package claudecode

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/aiusechat/chatstore"
	"github.com/wavetermdev/waveterm/pkg/aiusechat/uctypes"
	"github.com/wavetermdev/waveterm/pkg/web/sse"
)

// ClaudeCodeMessage is the native message type for the claude-code backend.
// It satisfies the uctypes.GenAIMessage interface.
type ClaudeCodeMessage struct {
	MessageId string           `json:"messageid"`
	Role      string           `json:"role"`
	Content   string           `json:"content"`
	SessionId string           `json:"sessionid,omitempty"`
	Usage     *uctypes.AIUsage `json:"usage,omitempty"`
}

func (m *ClaudeCodeMessage) GetMessageId() string       { return m.MessageId }
func (m *ClaudeCodeMessage) GetRole() string            { return m.Role }
func (m *ClaudeCodeMessage) GetUsage() *uctypes.AIUsage { return m.Usage }

// claudeCodeResult matches the JSON object emitted by `claude -p --output-format json`.
type claudeCodeResult struct {
	Type      string `json:"type"`
	Subtype   string `json:"subtype"`
	IsError   bool   `json:"is_error"`
	Result    string `json:"result"`
	SessionId string `json:"session_id"`
}

// extractSessionId returns the session_id from the most recent assistant message, or "".
func extractSessionId(msgs []uctypes.GenAIMessage) string {
	for i := len(msgs) - 1; i >= 0; i-- {
		if msg, ok := msgs[i].(*ClaudeCodeMessage); ok && msg.Role == "assistant" {
			return msg.SessionId
		}
	}
	return ""
}

// extractLatestUserMessage returns the Content of the most recent user message, or "".
func extractLatestUserMessage(msgs []uctypes.GenAIMessage) string {
	for i := len(msgs) - 1; i >= 0; i-- {
		if msg, ok := msgs[i].(*ClaudeCodeMessage); ok && msg.Role == "user" {
			return msg.Content
		}
	}
	return ""
}

// RunClaudeCodeChatStep executes one chat turn via the claude CLI.
func RunClaudeCodeChatStep(
	ctx context.Context,
	sseHandler *sse.SSEHandlerCh,
	chatOpts uctypes.WaveChatOpts,
	cont *uctypes.WaveContinueResponse,
) (*uctypes.WaveStopReason, []uctypes.GenAIMessage, *uctypes.RateLimitInfo, error) {
	chat := chatstore.DefaultChatStore.Get(chatOpts.ChatId)
	if chat == nil {
		return nil, nil, nil, fmt.Errorf("chat not found: %s", chatOpts.ChatId)
	}

	userMsg := extractLatestUserMessage(chat.NativeMessages)
	if userMsg == "" {
		return nil, nil, nil, fmt.Errorf("no user message found in chat %s", chatOpts.ChatId)
	}

	sessionId := extractSessionId(chat.NativeMessages)

	args := []string{"-p", "--output-format", "json"}
	if sessionId != "" {
		args = append(args, "--session-id", sessionId)
	}
	args = append(args, "--", userMsg)

	cmd := exec.CommandContext(ctx, "claude", args...)
	out, err := cmd.Output()
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			stderr := strings.TrimSpace(string(exitErr.Stderr))
			if stderr == "" {
				stderr = fmt.Sprintf("exit code %d", exitErr.ExitCode())
			}
			return nil, nil, nil, fmt.Errorf("claude command failed: %s", stderr)
		}
		if errors.Is(err, exec.ErrNotFound) {
			return nil, nil, nil, fmt.Errorf("claude binary not found; install Claude Code CLI from https://claude.ai/code")
		}
		return nil, nil, nil, fmt.Errorf("claude command error: %w", err)
	}

	var result claudeCodeResult
	if jsonErr := json.Unmarshal(out, &result); jsonErr != nil {
		return nil, nil, nil, fmt.Errorf("failed to parse claude output: %w", jsonErr)
	}

	if result.IsError {
		return nil, nil, nil, fmt.Errorf("claude returned error: %s", result.Result)
	}

	if err := sseHandler.SetupSSE(); err != nil {
		return nil, nil, nil, fmt.Errorf("failed to setup SSE: %w", err)
	}

	messageId := uuid.New().String()
	textId := uuid.New().String()
	sseHandler.AiMsgStart(messageId)
	sseHandler.AiMsgStartStep()
	sseHandler.AiMsgTextStart(textId)
	sseHandler.AiMsgTextDelta(textId, result.Result)
	sseHandler.AiMsgTextEnd(textId)
	sseHandler.AiMsgFinishStep()
	sseHandler.AiMsgFinish("end_turn", nil)

	retMsg := &ClaudeCodeMessage{
		MessageId: messageId,
		Role:      "assistant",
		Content:   result.Result,
		SessionId: result.SessionId,
	}

	stopReason := &uctypes.WaveStopReason{Kind: uctypes.StopKindDone}
	return stopReason, []uctypes.GenAIMessage{retMsg}, nil, nil
}

// ConvertAIMessageToNativeChatMessage converts a user-submitted AIMessage into a ClaudeCodeMessage.
func ConvertAIMessageToNativeChatMessage(aiMsg uctypes.AIMessage) (*ClaudeCodeMessage, error) {
	var parts []string
	for _, part := range aiMsg.Parts {
		if part.Type == uctypes.AIMessagePartTypeText && part.Text != "" {
			parts = append(parts, part.Text)
		}
	}
	return &ClaudeCodeMessage{
		MessageId: aiMsg.MessageId,
		Role:      "user",
		Content:   strings.Join(parts, "\n"),
	}, nil
}

// ConvertAIChatToUIChat converts the stored AIChat into a format the Wave UI can render.
func ConvertAIChatToUIChat(aiChat uctypes.AIChat) (*uctypes.UIChat, error) {
	uiChat := &uctypes.UIChat{
		ChatId:   aiChat.ChatId,
		APIType:  aiChat.APIType,
		Model:    aiChat.Model,
		Messages: make([]uctypes.UIMessage, 0, len(aiChat.NativeMessages)),
	}

	for _, genMsg := range aiChat.NativeMessages {
		msg, ok := genMsg.(*ClaudeCodeMessage)
		if !ok {
			continue
		}
		uiChat.Messages = append(uiChat.Messages, uctypes.UIMessage{
			ID:   msg.MessageId,
			Role: msg.Role,
			Parts: []uctypes.UIMessagePart{
				{Type: "text", Text: msg.Content},
			},
		})
	}
	return uiChat, nil
}

// GetFunctionCallInputByToolCallId returns nil — claude-code has no exposed tool calls.
func GetFunctionCallInputByToolCallId(_ uctypes.AIChat, _ string) *uctypes.AIFunctionCallInput {
	return nil
}

// UpdateToolUseData is a no-op for claude-code.
func UpdateToolUseData(_ string, _ string, _ uctypes.UIMessageDataToolUse) error {
	return nil
}

// RemoveToolUseCall is a no-op for claude-code.
func RemoveToolUseCall(_ string, _ string) error {
	return nil
}

// ConvertToolResultsToNativeChatMessage returns empty — claude-code handles tools internally.
func ConvertToolResultsToNativeChatMessage(_ []uctypes.AIToolResult) ([]uctypes.GenAIMessage, error) {
	return nil, nil
}
