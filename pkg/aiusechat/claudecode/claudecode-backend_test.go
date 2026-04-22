// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package claudecode

import (
	"testing"

	"github.com/wavetermdev/waveterm/pkg/aiusechat/uctypes"
)

func TestClaudeCodeMessageInterface(t *testing.T) {
	msg := &ClaudeCodeMessage{
		MessageId: "test-id-123",
		Role:      "user",
		Content:   "hello world",
		SessionId: "sess-abc",
	}

	if msg.GetMessageId() != "test-id-123" {
		t.Fatalf("expected message id %q, got %q", "test-id-123", msg.GetMessageId())
	}
	if msg.GetRole() != "user" {
		t.Fatalf("expected role %q, got %q", "user", msg.GetRole())
	}
	if msg.GetUsage() != nil {
		t.Fatalf("expected nil usage, got %v", msg.GetUsage())
	}
}

func TestConvertAIMessageToNativeChatMessage(t *testing.T) {
	aiMsg := uctypes.AIMessage{
		MessageId: "msg-xyz",
		Parts: []uctypes.AIMessagePart{
			{Type: "text", Text: "What is 2+2?"},
		},
	}

	native, err := ConvertAIMessageToNativeChatMessage(aiMsg)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if native.MessageId != "msg-xyz" {
		t.Fatalf("expected message id %q, got %q", "msg-xyz", native.MessageId)
	}
	if native.Role != "user" {
		t.Fatalf("expected role %q, got %q", "user", native.Role)
	}
	if native.Content != "What is 2+2?" {
		t.Fatalf("expected content %q, got %q", "What is 2+2?", native.Content)
	}
}

func TestConvertAIMessageMultiPart(t *testing.T) {
	aiMsg := uctypes.AIMessage{
		MessageId: "msg-multi",
		Parts: []uctypes.AIMessagePart{
			{Type: "text", Text: "line one"},
			{Type: "text", Text: "line two"},
		},
	}

	native, err := ConvertAIMessageToNativeChatMessage(aiMsg)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	expected := "line one\nline two"
	if native.Content != expected {
		t.Fatalf("expected content %q, got %q", expected, native.Content)
	}
}

func TestConvertAIChatToUIChat(t *testing.T) {
	aiChat := uctypes.AIChat{
		ChatId:  "chat-001",
		APIType: uctypes.APIType_ClaudeCode,
		NativeMessages: []uctypes.GenAIMessage{
			&ClaudeCodeMessage{MessageId: "m1", Role: "user", Content: "Hi"},
			&ClaudeCodeMessage{MessageId: "m2", Role: "assistant", Content: "Hello!", SessionId: "s1"},
		},
	}

	uiChat, err := ConvertAIChatToUIChat(aiChat)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if uiChat.ChatId != "chat-001" {
		t.Fatalf("expected chat id %q, got %q", "chat-001", uiChat.ChatId)
	}
	if len(uiChat.Messages) != 2 {
		t.Fatalf("expected 2 messages, got %d", len(uiChat.Messages))
	}
	if uiChat.Messages[0].Role != "user" {
		t.Fatalf("expected first message role %q, got %q", "user", uiChat.Messages[0].Role)
	}
	if uiChat.Messages[1].Role != "assistant" {
		t.Fatalf("expected second message role %q, got %q", "assistant", uiChat.Messages[1].Role)
	}
	if len(uiChat.Messages[1].Parts) != 1 || uiChat.Messages[1].Parts[0].Text != "Hello!" {
		t.Fatalf("expected assistant text %q, got %v", "Hello!", uiChat.Messages[1].Parts)
	}
}

func TestExtractSessionId(t *testing.T) {
	msgs := []uctypes.GenAIMessage{
		&ClaudeCodeMessage{MessageId: "m1", Role: "user", Content: "Hi"},
		&ClaudeCodeMessage{MessageId: "m2", Role: "assistant", Content: "Hello!", SessionId: "sess-111"},
		&ClaudeCodeMessage{MessageId: "m3", Role: "user", Content: "Follow-up"},
	}

	sid := extractSessionId(msgs)
	if sid != "sess-111" {
		t.Fatalf("expected session id %q, got %q", "sess-111", sid)
	}
}

func TestExtractSessionIdEmpty(t *testing.T) {
	msgs := []uctypes.GenAIMessage{
		&ClaudeCodeMessage{MessageId: "m1", Role: "user", Content: "First message"},
	}

	sid := extractSessionId(msgs)
	if sid != "" {
		t.Fatalf("expected empty session id, got %q", sid)
	}
}

func TestExtractLatestUserMessage(t *testing.T) {
	msgs := []uctypes.GenAIMessage{
		&ClaudeCodeMessage{MessageId: "m1", Role: "user", Content: "First"},
		&ClaudeCodeMessage{MessageId: "m2", Role: "assistant", Content: "Reply"},
		&ClaudeCodeMessage{MessageId: "m3", Role: "user", Content: "Second"},
	}

	content := extractLatestUserMessage(msgs)
	if content != "Second" {
		t.Fatalf("expected %q, got %q", "Second", content)
	}
}

func TestExtractSessionIdAssistantWithNoSession(t *testing.T) {
	msgs := []uctypes.GenAIMessage{
		&ClaudeCodeMessage{MessageId: "m1", Role: "user", Content: "Hi"},
		&ClaudeCodeMessage{MessageId: "m2", Role: "assistant", Content: "Hello!", SessionId: "sess-old"},
		&ClaudeCodeMessage{MessageId: "m3", Role: "user", Content: "Follow-up"},
		&ClaudeCodeMessage{MessageId: "m4", Role: "assistant", Content: "Sure!", SessionId: ""},
	}

	sid := extractSessionId(msgs)
	if sid != "" {
		t.Fatalf("expected empty session id when most recent assistant has none, got %q", sid)
	}
}
