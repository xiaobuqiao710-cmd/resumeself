/**
 * DeepSeek Messages API（Anthropic 兼容格式）协议类型。
 *
 * 为什么站内助手改用这套协议而不是原来的 OpenAI chat/completions：
 * DeepSeek 官网回答窗口里的「深度思考折叠面板 / 搜索了 N 个网页 / 正文引用角标」
 * 在这套协议里是**结构化内容块**（thinking、server_tool_use、web_search_tool_result、
 * text.citations），OpenAI 的 chat/completions 拿不到这些块，只能拿到一坨纯文本，
 * 想在前端还原官网观感就得自己反解 —— 那不叫兼容，叫猜。
 *
 * 类型取自 DeepSeek 官方开源 demo（MIT）：https://github.com/deepseek-ai/chat-demo
 * 文档：https://api-docs.deepseek.com/api/create-message
 */

export const DS_MODELS = ['deepseek-flash', 'deepseek-chat', 'deepseek-reasoner'] as const;

/** 正文引用：服务端把模型的引用标记还原成来源，挂在对应文本块上 */
export interface Citation {
  type: 'web_search_result_location';
  url: string;
  /** 查不到标题时为 null */
  title: string | null;
  /** 当前文本块截至该引用处的全部正文 */
  cited_text?: string;
  encrypted_index?: string;
}

/** 文本块：挂过引用的块之后，后续正文另起新块；同一块内引用按 url 去重 */
export interface TextBlock { type: 'text'; text: string; citations?: Citation[]; }
/** 思考块：签名在块结束前经 signature_delta 下发，值为本次响应的消息 id */
export interface ThinkingBlock { type: 'thinking'; thinking: string; signature?: string; }

export type ServerToolKind = 'search' | 'deep_search' | 'read_link' | 'image_search' | 'deep_image_search';

export type ServerToolInput =
  | { action: 'search'; query?: string; queries: string[] }
  | { action: 'open_page'; url: string }
  | { action: 'find_in_page'; url: string; pattern: string }
  | { action: 'read_link'; url: string };

export interface ServerToolUseBlock {
  type: 'server_tool_use';
  id: string;
  name: 'deepseek_web_search' | 'deepseek_read_url';
  input: ServerToolInput;
  caller?: { type: 'direct' };
  kind: ServerToolKind;
}

export interface WebSearchResult {
  type: 'web_search_result';
  title: string;
  url: string;
  image_url?: string;
  snippet?: string | null;
  site_icon?: string | null;
  site_name?: string | null;
  encrypted_content?: string;
  page_age?: string | null;
}

export interface WebSearchToolResultError { type: 'web_search_tool_result_error'; error_code: string; }

export interface WebSearchToolResultBlock {
  type: 'web_search_tool_result';
  tool_use_id: string;
  content: (WebSearchResult | WebSearchToolResultError)[];
  kind: ServerToolKind;
}

export interface WebFetchResult {
  type: 'web_fetch_result';
  url: string;
  content: { type: 'document'; source?: { type: 'text'; media_type: string; data: string }; title: string | null };
  published_at?: string | null;
}

export interface WebFetchToolResultError { type: 'web_fetch_tool_result_error'; error_code: string; }

export interface WebFetchToolResultBlock {
  type: 'web_fetch_tool_result';
  tool_use_id: string;
  content: WebFetchResult | WebFetchToolResultError;
  kind: 'read_link' | 'deep_search';
  /** 仅 read_link 成功时返回的加密页面，多轮请求需原样回传 */
  signature?: string;
}

export type ServerToolBlock = ServerToolUseBlock | WebSearchToolResultBlock | WebFetchToolResultBlock;

export type OutputBlockStart = TextBlock | ThinkingBlock | ServerToolBlock | ClientToolUseBlock;

export type ContentBlockDelta =
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; thinking: string }
  | { type: 'signature_delta'; signature: string }
  | { type: 'citations_delta'; citation: Citation }
  | { type: 'input_json_delta'; partial_json: string };

export type StopReason = 'end_turn' | 'max_tokens' | 'tool_use' | 'refusal';

export type MessageStreamEvent =
  | { type: 'message_start'; message: { id: string; model?: string } }
  | { type: 'content_block_start'; index: number; content_block: OutputBlockStart }
  | { type: 'content_block_delta'; index: number; delta: ContentBlockDelta }
  | { type: 'content_block_stop'; index: number }
  | { type: 'message_delta'; delta: { stop_reason: StopReason; title?: string; stop_details?: unknown } }
  | { type: 'message_stop' }
  | { type: 'ping' };

/* ---------------- 请求 ---------------- */

export interface ImageBlockParam {
  type: 'image';
  source:
    | { type: 'base64'; media_type: string; data: string }
    | { type: 'url'; url: string }
    | { type: 'file'; file_id: string };
}

export interface TextBlockParam { type: 'text'; text: string; }

export type UserContent = string | (TextBlockParam | ImageBlockParam)[];

export type AssistantBlockParam =
  | TextBlockParam
  | ThinkingBlock
  | Pick<ServerToolUseBlock, 'type' | 'id' | 'name' | 'input' | 'kind'>
  | WebFetchToolResultBlock
  | ClientToolUseBlock;

/**
 * 客户端工具调用（站内操作）。
 * 与 server_tool_use 的区别：那个是 DeepSeek 服务端自己执行的（联网搜索/读链接），
 * 这个要我们本地跑 —— 查岗位库、改投递状态、加日程之类。
 */
export interface ClientToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** 工具执行结果，回传时必须紧跟在带 tool_use 的 assistant 消息后面，且排在文本块之前。 */
export interface ToolResultBlockParam {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

export type MessageParam =
  | { role: 'user'; content: UserContent | (TextBlockParam | ImageBlockParam | ToolResultBlockParam)[] }
  | { role: 'assistant'; content: AssistantBlockParam[] };

/**
 * 工具声明。
 * ⚠️ 客户端工具**不能带 type** —— 文档写明传 `type: "custom"` 会直接 422；
 * `type` 是留给服务端工具的（deepseek_web_search / deepseek_read_url）。
 */
export type DsTool =
  | { type: 'deepseek_web_search'; name: 'deepseek_web_search' }
  | { type: 'deepseek_read_url'; name: 'deepseek_read_url' }
  | { name: string; description?: string; input_schema: Record<string, unknown> };

export interface CreateMessageRequest {
  model: string;
  system?: string;
  messages: MessageParam[];
  thinking: { type: 'enabled' | 'disabled' };
  tools?: DsTool[];
  safety_check?: { level: 'low' | 'high' };
  title?: { enabled: boolean };
  max_tokens?: number;
}

export interface ApiErrorBody {
  error: { message: string; type?: string; param?: string | null; code?: string | null };
}
