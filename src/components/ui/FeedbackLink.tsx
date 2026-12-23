import { Icon } from './Icon';

export function FeedbackLink() {
  return (
    <a className="btn btn--sm feedback-link"
      href="https://github.com/xiaobuqiao710-cmd/resumeself/issues/new?template=feedback.yml"
      target="_blank" rel="noopener noreferrer"
      aria-label="反馈（在新标签页打开 GitHub 公开 Issue 表单）"
      title="在 GitHub 上反馈问题或建议，提交后公开可见">
      <Icon name="feedback" size={16} />
      <span>反馈</span>
    </a>
  );
}
