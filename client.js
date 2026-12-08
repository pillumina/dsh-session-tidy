window.__ModuleLoader__.load({
  id: 'dsh-session-tidy',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useId, useMemo, useRef, useState } = React
    const h = React.createElement

    const PLUGIN_ID = 'dsh-session-tidy'
    const KIND = 'session-tidy'
    const PANEL_ID = 'dsh-session-tidy-panel'
    const NS = 'sessionTidy'

    // Document-relative routes: the Web page and the Desktop carrier both
    // resolve them against their own Host.
    const ROUTES = {
      snapshot: 'api/session-tidy/snapshot',
      verdict: 'api/session-tidy/verdict',
      act: 'api/session-tidy/act',
      mark: 'api/session-tidy/mark',
      config: 'api/session-tidy/config',
    }

    const MIN_THRESHOLD_DAYS = 1
    const MAX_THRESHOLD_DAYS = 3650
    const DEFAULT_THRESHOLD_DAYS = 7
    /** Archiving always asks first; the other batch actions ask once the selection passes this size. */
    const BULK_CONFIRM_THRESHOLD = 5
    const REQUEST_TIMEOUT_MS = 60_000

    const zh = {
      'tab.title': '会话收纳',
      'guide.description': '会话列表太长时用它：按理由把会话分成四段，批量归档、置顶或恢复。每行写明理由，不点确认不会归档任何会话，每次操作留痕。',
      'panel.title': '会话收纳',
      'head.title': '会话收纳',
      'head.counts': '建议归档 {suggested} · 暂缓 {hold} · 活跃 {active} · 已归档 {archived}',
      'control.search': '搜索标题或工作区',
      'control.threshold': '无活动天数',
      'control.thresholdHint': '闲置满这么多天的会话才会进入建议归档；对所有工作区生效，点「应用」后保存。',
      'control.apply': '应用',
      'control.refresh': '刷新',
      'control.retry': '重试',
      'control.log': '操作记录',
      'control.workspace': '工作区',
      'control.workspaceAll': '全部工作区',
      'control.sort': '排序',
      'control.focus': '只看待处理',
      'control.all': '显示全部',
      'control.expandAll': '全部展开',
      'control.collapseAll': '全部收起',
      'control.collapseSection': '收起「{section}」',
      'empty.nothingPending': '没有待处理的会话。其余 {count} 条都在使用中或已归档。',
      'sort.recent': '最近活动',
      'sort.created': '创建时间',
      'sort.title': '标题',
      'state.loading': '正在读取会话…',
      'section.suggested': '建议归档',
      'section.hold': '暂缓',
      'section.active': '活跃',
      'section.archived': '已归档',
      'section.selectAll': '全选「{section}」',
      'action.archive': '归档所选（{count}）',
      'action.forceArchive': '仍然归档所选（{count}）',
      'action.pin': '置顶所选（{count}）',
      'action.unpin': '取消置顶所选（{count}）',
      'action.unarchive': '取消归档所选（{count}）',
      'action.mark': '标记完成',
      'action.archiveRow': '收起来',
      'action.unmark': '清除完成标记',
      'action.open': '打开会话收纳',
      'action.back': '返回会话',
      'confirm.archive': '确认归档 {count} 条会话？归档后它们会从会话列表隐藏，可随时恢复。',
      'confirm.pin': '确认置顶 {count} 条会话？',
      'confirm.unpin': '确认取消置顶 {count} 条会话？',
      'confirm.unarchive': '确认取消归档 {count} 条会话？',
      'confirm.ok': '确认',
      'confirm.cancel': '取消',
      'notice.done.archive': '已归档 {ok} 条会话。',
      'notice.done.pin': '已置顶 {ok} 条会话。',
      'notice.done.unpin': '已取消置顶 {ok} 条会话。',
      'notice.done.unarchive': '已取消归档 {ok} 条会话。',
      'notice.partial.archive': '已归档 {ok} 条，{failed} 条未归档：',
      'notice.partial.pin': '已置顶 {ok} 条，{failed} 条未置顶：',
      'notice.partial.unpin': '已取消置顶 {ok} 条，{failed} 条未取消：',
      'notice.partial.unarchive': '已取消归档 {ok} 条，{failed} 条未取消：',
      'notice.more': '另有 {count} 条失败，详见操作记录。',
      'notice.none': '这一段没有选中的会话。',
      'notice.marked': '已标记完成，下次刷新生效。',
      'notice.unmarked': '已清除完成标记。',
      'notice.threshold': '无活动天数已改为 {days} 天。',
      'reason.idle': '{days} 天无活动',
      'reason.marked': '已标记完成',
      'reason.domain': '诊断已收尾（{status}）',
      'reason.pinned': '已置顶，不建议归档',
      'reason.current': '当前会话，不建议归档',
      'reason.running': '运行中',
      'reason.fresh': '{days} 天内有活动，未满 {threshold} 天',
      'blocker.activity': '仍有活动（{kinds}）',
      'blocker.unanswered': '最后一条是用户消息，尚未回应',
      'blocker.turn': '上一轮未正常结束（{reason}）',
      'blocker.unverified': '本次未读日志，再刷新一次会继续读取',
      'blocker.no-activity-data': 'Harness 没给出这条会话的活动时间，暂不判断',
      'kind.turn': '对话轮次',
      'kind.job': '后台任务',
      'kind.subagent': '子代理',
      'kind.schedule': '定时任务',
      'kind.unknown': '未知',
      'status.resolved': '已定位',
      'status.escalated': '已转交他人',
      'status.archived': '不再跟进',
      'status.in_progress': '进行中',
      'status.unknown': '状态未记录',
      'turnReason.aborted': '已中止',
      'turnReason.blocked': '被拦截',
      'turnReason.error': '出错',
      'turnReason.max-tokens': '超出长度上限',
      'turnReason.interrupted': '被中断',
      'turnReason.forked': '已分叉',
      'turnReason.unknown': '未知',
      'code.active': '仍有活动，未归档',
      'code.archived': '已归档，不能置顶',
      'code.unknown': '会话已不存在',
      'code.failed': 'Harness 拒绝：{message}',
      'logKind.archive': '归档',
      'logKind.unarchive': '取消归档',
      'logKind.pin': '置顶',
      'logKind.unpin': '取消置顶',
      'logKind.mark-done': '标记完成',
      'logKind.unmark': '清除完成标记',
      'logKind.set-threshold': '修改无活动天数',
      'log.title': '操作记录（最近 {count} 条）',
      'log.path': '日志文件：{path}',
      'log.empty': '还没有操作记录。',
      'log.threshold': '{days} 天',
      'log.unchanged': '本来就在这个状态',
      'meta.ungrouped': '未归入工作区',
      'meta.untitled': '（无标题）',
      'time.today': '今天',
      'time.daysAgo': '{days} 天前',
      'time.hoursAgo': '{hours} 小时前',
      'time.minutesAgo': '{minutes} 分钟前',
      'time.justNow': '刚刚',
      'tag.current': '当前',
      'activity.running': '运行中',
      'activity.fresh': '一小时内用过',
      'activity.today': '今天用过',
      'activity.week': '本周用过',
      'activity.old': '很久没动',
      'verdict.suggested': '可以归档',
      'verdict.marked': '已标记完成，可以归档',
      'verdict.diagnosed': '诊断已收尾，可以归档',
      'verdict.hold': '先别收，还有事没说完',
      'verdict.active': '还在用',
      'verdict.archived': '已归档',
      'empty.suggested': '没有建议归档的会话。',
      'empty.hold': '没有暂缓的会话。',
      'empty.active': '没有活跃会话。',
      'empty.archived': '没有已归档的会话。',
      'empty.search': '没有匹配的会话。',
      'empty.searchSection': '本段没有匹配的会话。',
      'error.load': '读取会话失败：{message}',
      'error.action': '操作失败：{message}',
      'error.offline': '连不上 Harness，确认它正在运行后重试。',
      'error.timeout': '读取超时，请重试。',
      'error.threshold': '天数必须是 {min} 到 {max} 的整数。',
    }

    const en = {
      'tab.title': 'Session tidy',
      'guide.description': 'Use it when the session list gets long: it sorts sessions into four sections by reason, then archives, pins, or restores them in bulk. Every row states its reason, nothing is archived without your confirmation, and every action is logged.',
      'panel.title': 'Session tidy',
      'head.title': 'Session tidy',
      'head.counts': '{suggested} suggested · {hold} held back · {active} active · {archived} archived',
      'control.search': 'Search titles or workspaces',
      'control.threshold': 'Idle days',
      'control.thresholdHint': 'A session is only suggested after this many idle days. It applies to every workspace and is saved when you apply it.',
      'control.apply': 'Apply',
      'control.refresh': 'Refresh',
      'control.retry': 'Retry',
      'control.log': 'Action log',
      'control.workspace': 'Workspace',
      'control.workspaceAll': 'All workspaces',
      'control.sort': 'Sort',
      'control.focus': 'Needs attention only',
      'control.all': 'Show all',
      'control.expandAll': 'Expand all',
      'control.collapseAll': 'Collapse all',
      'control.collapseSection': 'Collapse {section}',
      'empty.nothingPending': 'Nothing needs attention. The other {count} sessions are in use or archived.',
      'sort.recent': 'Last activity',
      'sort.created': 'Created',
      'sort.title': 'Title',
      'state.loading': 'Reading sessions…',
      'section.suggested': 'Suggested for archiving',
      'section.hold': 'Held back',
      'section.active': 'Active',
      'section.archived': 'Archived',
      'section.selectAll': 'Select all in {section}',
      'action.archive': 'Archive selected ({count})',
      'action.forceArchive': 'Archive anyway ({count})',
      'action.pin': 'Pin selected ({count})',
      'action.unpin': 'Unpin selected ({count})',
      'action.unarchive': 'Unarchive selected ({count})',
      'action.mark': 'Mark done',
      'action.archiveRow': 'Put away',
      'action.unmark': 'Clear done mark',
      'action.open': 'Open session tidy',
      'action.back': 'Back to the conversation',
      'confirm.archive': 'Archive {count} sessions? They leave the session list and can be restored at any time.',
      'confirm.pin': 'Pin {count} sessions?',
      'confirm.unpin': 'Unpin {count} sessions?',
      'confirm.unarchive': 'Unarchive {count} sessions?',
      'confirm.ok': 'Confirm',
      'confirm.cancel': 'Cancel',
      'notice.done.archive': 'Archived {ok} sessions.',
      'notice.done.pin': 'Pinned {ok} sessions.',
      'notice.done.unpin': 'Unpinned {ok} sessions.',
      'notice.done.unarchive': 'Unarchived {ok} sessions.',
      'notice.partial.archive': 'Archived {ok}; {failed} not archived:',
      'notice.partial.pin': 'Pinned {ok}; {failed} not pinned:',
      'notice.partial.unpin': 'Unpinned {ok}; {failed} not unpinned:',
      'notice.partial.unarchive': 'Unarchived {ok}; {failed} not unarchived:',
      'notice.more': '{count} more failed; see the action log.',
      'notice.none': 'No sessions are selected in this section.',
      'notice.marked': 'Marked done; it applies on the next refresh.',
      'notice.unmarked': 'Done mark cleared.',
      'notice.threshold': 'Idle window set to {days} days.',
      'reason.idle': 'No activity for {days} days',
      'reason.marked': 'Marked done',
      'reason.domain': 'Diagnosis closed ({status})',
      'reason.pinned': 'Pinned, so never suggested',
      'reason.current': 'The session you are in, so never suggested',
      'reason.running': 'Running',
      'reason.fresh': 'Active within {days} days, under the {threshold}-day window',
      'blocker.activity': 'Still active ({kinds})',
      'blocker.unanswered': 'The last message is yours and has no reply',
      'blocker.turn': 'The last turn did not complete ({reason})',
      'blocker.unverified': 'Log not read this time; refresh again to continue',
      'blocker.no-activity-data': 'Harness gave no activity time for this session, so it is not judged',
      'kind.turn': 'turn',
      'kind.job': 'background job',
      'kind.subagent': 'subagent',
      'kind.schedule': 'scheduled task',
      'kind.unknown': 'unknown',
      'status.resolved': 'located',
      'status.escalated': 'handed off',
      'status.archived': 'no longer followed',
      'status.in_progress': 'in progress',
      'status.unknown': 'status not recorded',
      'turnReason.aborted': 'aborted',
      'turnReason.blocked': 'blocked',
      'turnReason.error': 'errored',
      'turnReason.max-tokens': 'hit the length limit',
      'turnReason.interrupted': 'interrupted',
      'turnReason.forked': 'forked',
      'turnReason.unknown': 'unknown',
      'code.active': 'still active, not archived',
      'code.archived': 'archived, so it cannot be pinned',
      'code.unknown': 'the session no longer exists',
      'code.failed': 'Harness refused: {message}',
      'logKind.archive': 'archive',
      'logKind.unarchive': 'unarchive',
      'logKind.pin': 'pin',
      'logKind.unpin': 'unpin',
      'logKind.mark-done': 'mark done',
      'logKind.unmark': 'clear done mark',
      'logKind.set-threshold': 'set idle days',
      'log.title': 'Action log (latest {count})',
      'log.path': 'Log file: {path}',
      'log.empty': 'No actions recorded yet.',
      'log.threshold': '{days} days',
      'log.unchanged': 'already in that state',
      'meta.ungrouped': 'Not in a workspace',
      'meta.untitled': '(untitled)',
      'time.today': 'today',
      'time.daysAgo': '{days} days ago',
      'time.hoursAgo': '{hours} hours ago',
      'time.minutesAgo': '{minutes} minutes ago',
      'time.justNow': 'just now',
      'tag.current': 'current',
      'activity.running': 'running',
      'activity.fresh': 'used within the hour',
      'activity.today': 'used today',
      'activity.week': 'used this week',
      'activity.old': 'idle for a long while',
      'verdict.suggested': 'Ready to archive',
      'verdict.marked': 'Marked done, ready to archive',
      'verdict.diagnosed': 'Diagnosis closed, ready to archive',
      'verdict.hold': 'Leave it: something is unfinished',
      'verdict.active': 'Still in use',
      'verdict.archived': 'Archived',
      'empty.suggested': 'No sessions are suggested for archiving.',
      'empty.hold': 'No sessions are held back.',
      'empty.active': 'No active sessions.',
      'empty.archived': 'No archived sessions.',
      'empty.search': 'No sessions match the search.',
      'empty.searchSection': 'No sessions in this section match the search.',
      'error.load': 'Could not read sessions: {message}',
      'error.action': 'The action failed: {message}',
      'error.offline': 'Cannot reach Harness; check that it is running, then retry.',
      'error.timeout': 'Reading timed out; retry.',
      'error.threshold': 'Days must be a whole number from {min} to {max}.',
    }

    const KNOWN_KEYS = new Set(Object.keys(zh))

    const STYLES = `
.dstidy-root{display:flex;flex-direction:column;height:100%;min-height:0;box-sizing:border-box;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}
.dstidy-page{--tidy-inset:clamp(20px,3.5vw,40px);--tidy-top-inset:24px;--tidy-row-inset:10px;--tidy-gap:8px;padding:0 var(--tidy-inset);height:100%;overflow:auto}
.dstidy-head{display:flex;flex-direction:column;gap:12px;padding:var(--tidy-top-inset) 0 16px;box-sizing:border-box}
.dstidy-title-row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.dstidy-title{margin:0;font-size:20px;line-height:28px;font-weight:500}
.dstidy-title-actions{display:inline-flex;align-items:center;gap:8px}
.dstidy-counts{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dstidy-overview{display:flex;width:100%;height:4px;gap:2px;border-radius:2px;overflow:hidden}
.dstidy-overview-segment{display:block;height:100%;border-radius:2px;background:var(--dsw-alias-border-l2)}
.dstidy-overview-segment[data-section="suggested"]{background:var(--dsw-alias-state-warn-primary)}
.dstidy-overview-segment[data-section="hold"]{background:var(--dsw-alias-label-dimmed)}
.dstidy-overview-segment[data-section="active"]{background:color-mix(in srgb, var(--dsw-alias-label-secondary) 55%, transparent)}
.dstidy-overview-segment[data-section="archived"]{background:var(--dsw-alias-border-l2)}
.dstidy-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dstidy-input{box-sizing:border-box;height:28px;min-width:0;flex:1 1 180px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.dstidy-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.dstidy-input:focus-visible{outline:none;border-color:var(--dsw-alias-border-selected)}
.dstidy-input[aria-invalid="true"]{border-color:var(--dsw-alias-state-error-primary)}
.dstidy-select{box-sizing:border-box;height:28px;max-width:200px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.dstidy-select:focus-visible{outline:none;border-color:var(--dsw-alias-border-selected)}
.dstidy-threshold{display:inline-flex;align-items:center;gap:6px;flex:none;white-space:nowrap;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dstidy-input-number{flex:0 0 66px;width:66px}
.dstidy-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1;white-space:nowrap;cursor:pointer}
.dstidy-btn:hover:not(:disabled):not([aria-disabled="true"]){background:var(--dsw-alias-interactive-bg-hover)}
.dstidy-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dstidy-btn:disabled,.dstidy-btn[aria-disabled="true"]{opacity:.45;cursor:default}
.dstidy-btn-primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dstidy-btn-link{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary);padding:0 8px}
.dstidy-btn-link:hover:not(:disabled){background:transparent;color:var(--dsw-alias-label-primary)}
.dstidy-notice{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);font-size:13px}
.dstidy-error{color:var(--dsw-alias-state-error-primary)}
.dstidy-confirm{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);font-size:13px}
.dstidy-confirm-text{flex:1 1 200px;min-width:0}
.dstidy-body{display:flex;flex-direction:column;gap:20px;padding:0 0 40px}
.dstidy-section{display:flex;flex-direction:column;gap:var(--tidy-gap)}
.dstidy-section-head{display:flex;align-items:center;gap:8px;min-height:26px}
.dstidy-section-toggle{appearance:none;display:flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0;padding:2px 4px;margin-left:-4px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.dstidy-section-toggle:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dstidy-section-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dstidy-section-chevron{flex:none;appearance:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:14px;line-height:1;cursor:pointer}
.dstidy-section-chevron:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.dstidy-section-chevron:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dstidy-section-title{flex:1;margin:0;font-size:14px;line-height:22px;font-weight:500}
.dstidy-section[data-open="false"] .dstidy-section-title{font-weight:400;color:var(--dsw-alias-label-secondary)}
.dstidy-section-count{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.dstidy-section-actions{display:inline-flex;gap:6px}
.dstidy-group{display:flex;flex-direction:column;gap:2px}
.dstidy-group-title{padding:6px 4px 2px;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-tertiary)}
.dstidy-row{display:flex;align-items:flex-start;gap:10px;padding:var(--tidy-row-inset) 10px;margin:0 -10px;border-radius:var(--dsw-radius-xl);cursor:default}
@media (hover: hover){.dstidy-row:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dstidy-check{flex:none;margin:3px 0 0;accent-color:var(--dsw-alias-brand-primary)}
.dstidy-row-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}
.dstidy-row-title{font-size:14px;line-height:20px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dstidy-row-meta{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dstidy-row-when{flex:none;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.dstidy-row-why{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dstidy-tag{flex:none;padding:1px 7px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.dstidy-empty{padding:12px 4px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dstidy-log{padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xl);font-size:12px}
.dstidy-log-title{font-weight:500}
.dstidy-log-path{margin-top:2px;color:var(--dsw-alias-label-tertiary);word-break:break-all}
.dstidy-log-rows{max-height:160px;margin-top:6px;overflow:auto}
.dstidy-log-row{padding:2px 0;color:var(--dsw-alias-label-secondary);word-break:break-all}
.dstidy-sidebar-dot{display:none}
.dstidy-hover{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dstidy-hover-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-secondary)}
.dstidy-hover-dot[data-level="suggested"]{background:var(--dsw-alias-state-warn-primary)}
.dstidy-hover-dot[data-level="hold"]{background:var(--dsw-alias-label-dimmed)}
.dstidy-hover-dot[data-level="active"]{background:var(--dsw-alias-label-secondary)}
.dstidy-hover-dot[data-level="archived"]{background:var(--dsw-alias-border-l2)}
.dstidy-row-button{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dstidy-row-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dstidy-row-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dstidy-row-button:disabled{opacity:.45;cursor:default}
.dstidy-open{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-lg);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dstidy-open:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dstidy-open:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
`

    // The pure view rules below are the same ones `lib/view.js` holds for the
    // Node tests. A browser bundle cannot import its own package (the client
    // module system refuses a row that declares itself), so the two copies are
    // kept in step by `npm run check`.

    /** The four sections, in the order the panel shows them. */
    const SECTION_ORDER = ['suggested', 'hold', 'active', 'archived']

    /** The batch action each section offers. */
    const SECTION_ACTIONS = {
      suggested: [{ action: 'archive', label: 'action.archive' }],
      hold: [{ action: 'archive', label: 'action.forceArchive' }],
      active: [{ action: 'pin', label: 'action.pin' }, { action: 'unpin', label: 'action.unpin' }],
      archived: [{ action: 'unarchive', label: 'action.unarchive' }],
    }

    /**
     * Whether a row passes the search box and the workspace filter.
     * @param row - one session row.
     * @param needle - the lower-cased search text.
     * @param workspaces - the workspace list.
     * @param workspaceFilter - the chosen workspace id, or '' for all.
     * @returns whether the row is visible.
     */
    function rowMatches(row, needle, workspaces, workspaceFilter) {
      if (workspaceFilter !== '' && row.workspaceId !== workspaceFilter) return false
      if (needle === '') return true
      const title = (row.title ?? '').toLowerCase()
      const workspace = (workspaces.find(entry => entry.id === row.workspaceId)?.title ?? '').toLowerCase()
      return title.includes(needle) || workspace.includes(needle)
    }

    /**
     * Group rows by workspace, keeping the registry's workspace order and
     * collecting the rows of no known workspace into one group at the end.
     * @param rows - the rows to group.
     * @param workspaces - the workspace list, in registry order.
     * @param knownWorkspaceIds - the ids the registry knows.
     * @returns the groups, each with its rows.
     */
    function groupRows(rows, workspaces, knownWorkspaceIds) {
      const byWorkspace = new Map()
      const ungrouped = []
      for (const row of rows) {
        if (row.workspaceId !== null && knownWorkspaceIds.has(row.workspaceId)) {
          if (!byWorkspace.has(row.workspaceId)) byWorkspace.set(row.workspaceId, [])
          byWorkspace.get(row.workspaceId).push(row)
        } else {
          ungrouped.push(row)
        }
      }
      const groups = []
      for (const workspace of workspaces) {
        const list = byWorkspace.get(workspace.id)
        if (list !== undefined) groups.push({ id: workspace.id, title: workspace.title, rows: list })
      }
      if (ungrouped.length > 0) groups.push({ id: '', title: null, rows: ungrouped })
      return groups
    }

    /**
     * Order the rows of one section.
     * @param rows - the rows to order.
     * @param mode - 'recent', 'created', or 'title'.
     * @returns the ordered rows.
     */
    function sortRows(rows, mode) {
      const ordered = [...rows]
      if (mode === 'created') {
        ordered.sort((left, right) => right.createdAt - left.createdAt)
      } else if (mode === 'title') {
        ordered.sort((left, right) => (left.title ?? '').localeCompare(right.title ?? '', undefined, { numeric: true }))
      } else {
        ordered.sort((left, right) => right.updatedAt - left.updatedAt)
      }
      return ordered
    }

    /**
     * Build the section list the panel renders.
     * @param input - the snapshot's rows and workspaces, the search text, the
     *   workspace filter, the sort mode, the current time, and the idle window.
     * @returns one entry per section: its key, its rows grouped by workspace,
     *   and how many rows it holds in total.
     */
    function buildSections(input) {
      const { rows, workspaces, knownWorkspaceIds, needle, workspaceFilter, sortMode } = input
      const visible = rows.filter(row => rowMatches(row, needle, workspaces, workspaceFilter))
      return SECTION_ORDER.map(key => {
        const own = visible.filter(row => row.section === key)
        const grouped = groupRows(sortRows(own, sortMode), workspaces, knownWorkspaceIds)
        return { key, groups: grouped, total: own.length }
      })
    }

    /**
     * Complete a snapshot from the Host: fill in what the panel relies on, and
     * index the rows by id.
     * @param raw - the snapshot the Host sent.
     * @param fallbackThresholdDays - the window to use when the Host sent none.
     * @returns the complete snapshot.
     */
    function normalizeSnapshot(raw, fallbackThresholdDays) {
      const sessions = Array.isArray(raw?.sessions) ? raw.sessions : []
      const workspaces = Array.isArray(raw?.workspaces) ? raw.workspaces : []
      const counts = { active: 0, suggested: 0, hold: 0, archived: 0 }
      const rowsById = new Map()
      for (const row of sessions) {
        if (row === null || typeof row !== 'object' || typeof row.id !== 'string') continue
        rowsById.set(row.id, row)
        if (Object.hasOwn(counts, row.section)) counts[row.section] += 1
      }
      return {
        thresholdDays: Number.isFinite(raw?.thresholdDays) ? raw.thresholdDays : fallbackThresholdDays,
        workspaces,
        sessions: [...rowsById.values()],
        counts,
        rowsById,
        workspaceIds: new Set(workspaces.map(workspace => workspace.id)),
        log: Array.isArray(raw?.log) ? raw.log : [],
        logPath: typeof raw?.logPath === 'string' ? raw.logPath : '',
      }
    }

    /** The hover card's line: what the panel would say about this session. */
    function verdictText(verdict, t) {
      if (verdict.section === 'suggested') {
        if (verdict.reason === 'marked') return t('verdict.marked')
        if (verdict.reason === 'domain') return t('verdict.diagnosed')
        return t('verdict.suggested')
      }
      if (verdict.section === 'hold') return t('verdict.hold')
      if (verdict.section === 'archived') return t('verdict.archived')
      return t('verdict.active')
    }

    /** One band of the overview strip: a section's share of every session. */
    function OverviewBar(props) {
      const { counts, total, t } = props
      const segments = [
        { key: 'suggested', weight: counts.suggested },
        { key: 'hold', weight: counts.hold },
        { key: 'active', weight: counts.active },
        { key: 'archived', weight: counts.archived },
      ]
      if (total === 0) return null
      return h('div', { className: 'dstidy-overview', role: 'img', 'aria-label': t('head.counts', counts) },
        segments.map(segment => h('span', {
          key: segment.key,
          className: 'dstidy-overview-segment',
          'data-section': segment.key,
          style: { flexGrow: String(Math.max(segment.weight, 0.0001)), flexBasis: '0' },
          title: `${t(`section.${segment.key}`)} · ${segment.weight}`,
        })))
    }

    /** The guide entry's icon: two session rows and one folded away. */
    function TidyIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 18
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('rect', { x: 3.5, y: 4, width: 17, height: 4.5, rx: 1.5 }),
      h('rect', { x: 3.5, y: 10.5, width: 17, height: 4.5, rx: 1.5 }),
      h('path', { d: 'M6 19.5h12', opacity: 0.45 }))
    }

    /** A checkbox that can show the partly-selected state, which React does not set from props. */
    function SectionCheckbox(props) {
      const ref = useRef(null)
      useEffect(() => {
        if (ref.current !== null) ref.current.indeterminate = props.indeterminate
      }, [props.indeterminate])
      return h('input', {
        ref,
        type: 'checkbox',
        className: 'dstidy-check',
        checked: props.checked,
        onChange: props.onChange,
        disabled: props.disabled,
        'aria-label': props.label,
      })
    }

    async function request(url, init, signal) {
      const signals = []
      if (signal !== undefined) signals.push(signal)
      if (typeof AbortSignal.timeout === 'function') signals.push(AbortSignal.timeout(REQUEST_TIMEOUT_MS))
      const combined = signals.length === 0
        ? undefined
        : signals.length === 1
          ? signals[0]
          : typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : signals[0]
      const response = await fetch(url, { ...init, ...(combined === undefined ? {} : { signal: combined }) })
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok || data === null || data.ok !== true) {
        const detail = data?.error?.message
        throw new Error(typeof detail === 'string' && detail !== '' ? detail : `HTTP ${response.status}`)
      }
      return data
    }

    const getJson = (url, signal) => request(url, { headers: { accept: 'application/json' } }, signal)
    const postJson = (url, body) => request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    /** The session on screen, or '' when there is none. */
    function currentSessionId(ctx) {
      try {
        const key = ctx.uiSession?.adapter?.current?.getSnapshot?.()?.key
        return typeof key === 'string' ? key : ''
      } catch {
        return ''
      }
    }

    /** Turn a failed read into something the user can act on. */
    function friendlyError(error, t) {
      const name = error?.name
      if (name === 'TimeoutError' || name === 'AbortError') return t('error.timeout')
      const message = messageOf(error)
      if (/failed to fetch|networkerror|load failed/i.test(message)) return t('error.offline')
      return t('error.load', { message })
    }

    /** Translate a Harness enum value, showing the raw value when it is not one we know. */
    function label(t, prefix, value) {
      if (typeof value !== 'string' || value === '') return t('kind.unknown')
      const key = `${prefix}.${value}`
      return KNOWN_KEYS.has(key) ? t(key) : value
    }

    function ageText(days, t) {
      return days <= 0 ? t('time.today') : t('time.daysAgo', { days })
    }

    /** The session's last activity as a relative time, the way the harness words it. */
    function relativeTime(updatedAt, now, t) {
      const age = Math.max(0, now - updatedAt)
      const minutes = Math.floor(age / 60000)
      if (minutes < 1) return t('time.justNow')
      if (minutes < 60) return t('time.minutesAgo', { minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('time.hoursAgo', { hours })
      const days = Math.floor(hours / 24)
      if (days < 30) return t('time.daysAgo', { days })
      return t('time.daysAgo', { days })
    }

    function blockerText(blocker, t) {
      if (blocker.code === 'activity') {
        const kinds = Array.isArray(blocker.kinds) ? blocker.kinds : []
        return t('blocker.activity', { kinds: kinds.map(kind => label(t, 'kind', kind)).join(', ') })
      }
      if (blocker.code === 'unanswered') return t('blocker.unanswered')
      if (blocker.code === 'turn-not-completed') return t('blocker.turn', { reason: label(t, 'turnReason', blocker.reason) })
      if (blocker.code === 'no-activity-data') return t('blocker.no-activity-data')
      return t('blocker.unverified')
    }

    /** The one line under a row's title: why this session sits in this section. */
    function describeRow(row, t, thresholdDays) {
      if (row.section === 'suggested') {
        if (row.reason === 'marked') return t('reason.marked')
        if (row.reason === 'domain') return t('reason.domain', { status: label(t, 'status', row.domain?.status) })
        return t('reason.idle', { days: row.ageDays })
      }
      if (row.section === 'hold') return row.blockers.map(blocker => blockerText(blocker, t)).join(' · ')
      if (row.section === 'active') {
        if (row.running) return t('reason.running')
        if (row.reason === 'current') return t('reason.current')
        if (row.reason === 'pinned') return t('reason.pinned')
        return t('reason.fresh', { days: row.ageDays, threshold: thresholdDays })
      }
      return ageText(row.ageDays, t)
    }

    function logLine(entry, t, rowsById) {
      const when = Number.isFinite(entry.at)
        ? new Date(entry.at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
        : ''
      const what = label(t, 'logKind', entry.kind)
      const who = entry.sessionId === null || entry.sessionId === undefined
        ? (Number.isFinite(entry.value) ? t('log.threshold', { days: entry.value }) : '')
        : (rowsById.get(entry.sessionId)?.title ?? entry.sessionId)
      const outcome = entry.ok ? (entry.changed === false ? t('log.unchanged') : '') : label(t, 'code', entry.code)
      return [when, what, who, outcome].filter(part => part !== '').join(' · ')
    }

    /**
     * The panel body, shared by the right-sidebar tab and the global page.
     * @param props.sessionId - the session the sidebar tab belongs to; empty on the global page.
     */
    function createBody(ctx, fallbackT) {
      return function TidyPanel(props) {
        const t = typeof props.t === 'function' ? props.t : fallbackT
        // The global page replaces the conversation, so it offers the way back;
        // the sidebar tab sits beside the conversation and needs no such button.
        const asPage = props.variant === 'page'
        const [snapshot, setSnapshot] = useState(null)
        const [loading, setLoading] = useState(true)
        const [error, setError] = useState(null)
        const [notice, setNotice] = useState(null)
        const [selected, setSelected] = useState(() => new Set())
        const [pending, setPending] = useState(null)
        const [busy, setBusy] = useState(false)
        const [query, setQuery] = useState('')
        const [workspaceFilter, setWorkspaceFilter] = useState('')
        const [sortMode, setSortMode] = useState('recent')
        const [thresholdDraft, setThresholdDraft] = useState('')
        const [thresholdInvalid, setThresholdInvalid] = useState(false)
        const [showLog, setShowLog] = useState(false)
        // The default view is what needs a decision; the rest is one click away.
        // Which sections are open. The two that need a decision start open;
        // the rest stay one line each, so their names and counts stay visible.
        const [open, setOpen] = useState(() => new Set(['suggested', 'hold']))
        const panelRef = useRef(null)
        const confirmCancelRef = useRef(null)
        const savedThreshold = useRef(null)
        const requestSeq = useRef(0)
        const abortRef = useRef(null)
        // Reads keep the latest translator without reloading the snapshot when the language changes.
        const translate = useRef(t)
        translate.current = t
        const idPrefix = useId()

        const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
        // The global page has no session of its own, so it reads the one on
        // screen: the session the user is reading is never suggested.
        const currentId = sessionId === '' ? currentSessionId(ctx) : sessionId
        const snapshotRoute = currentId === ''
          ? ROUTES.snapshot
          : `${ROUTES.snapshot}?current=${encodeURIComponent(currentId)}`

        const refresh = useCallback(async ({ keepSelection = true } = {}) => {
          const seq = ++requestSeq.current
          abortRef.current?.abort()
          const controller = new AbortController()
          abortRef.current = controller
          setLoading(true)
          try {
            const data = await getJson(snapshotRoute, controller.signal)
            // A slower earlier request must never overwrite a newer one.
            if (seq !== requestSeq.current) return
            const next = normalizeSnapshot(data.snapshot, DEFAULT_THRESHOLD_DAYS)
            setSnapshot(next)
            if (savedThreshold.current !== next.thresholdDays) {
              savedThreshold.current = next.thresholdDays
              setThresholdDraft(String(next.thresholdDays))
              setThresholdInvalid(false)
            }
            setSelected(previous => (keepSelection
              ? new Set([...previous].filter(id => next.rowsById.has(id)))
              : new Set()))
            setPending(null)
            setError(null)
          } catch (cause) {
            if (seq !== requestSeq.current || controller.signal.aborted) return
            setError(friendlyError(cause, translate.current))
          } finally {
            if (seq === requestSeq.current) setLoading(false)
          }
        }, [snapshotRoute])

        useEffect(() => {
          void refresh()
          return () => abortRef.current?.abort()
        }, [refresh])

        // The confirmation takes the keyboard: focus lands on Cancel, Escape
        // backs out, and closing returns focus to the button that opened it.
        useEffect(() => {
          if (pending === null) return undefined
          confirmCancelRef.current?.focus()
          const onKeyDown = event => {
            if (event.key === 'Escape') setPending(null)
          }
          document.addEventListener('keydown', onKeyDown)
          return () => {
            document.removeEventListener('keydown', onKeyDown)
            panelRef.current?.querySelector(`[data-dstidy-trigger="${pending.sectionKey}"]`)?.focus()
          }
        }, [pending])

        const needle = query.trim().toLowerCase()

        const changeQuery = useCallback(value => {
          const next = value.trim().toLowerCase()
          setQuery(value)
          setPending(null)
          // A ticked row the search hides must not stay ticked: the buttons
          // act on what the user can see.
          setSelected(previous => {
            if (snapshot === null) return previous
            const kept = new Set()
            for (const id of previous) {
              const row = snapshot.rowsById.get(id)
              if (row !== undefined && rowMatches(row, next, snapshot.workspaces, workspaceFilter)) kept.add(id)
            }
            return kept
          })
        }, [snapshot, workspaceFilter])

        const changeWorkspace = useCallback(value => {
          setWorkspaceFilter(value)
          setPending(null)
          setSelected(previous => {
            if (snapshot === null) return previous
            const kept = new Set()
            for (const id of previous) {
              const row = snapshot.rowsById.get(id)
              if (row !== undefined && rowMatches(row, needle, snapshot.workspaces, value)) kept.add(id)
            }
            return kept
          })
        }, [snapshot, needle])

        const toggle = useCallback(id => {
          setPending(null)
          setSelected(previous => {
            const next = new Set(previous)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
          })
        }, [])

        const toggleMany = useCallback((ids, on) => {
          setPending(null)
          setSelected(previous => {
            const next = new Set(previous)
            for (const id of ids) {
              if (on) next.add(id)
              else next.delete(id)
            }
            return next
          })
        }, [])

        const runAction = useCallback(async (action, ids) => {
          if (ids.length === 0) {
            setNotice({ tone: 'info', text: t('notice.none') })
            return
          }
          setBusy(true)
          setPending(null)
          try {
            const data = await postJson(ROUTES.act, { action, sessionIds: ids })
            const failed = data.results.filter(result => !result.ok)
            const ok = data.results.length - failed.length
            const summary = failed.length === 0
              ? t(`notice.done.${action}`, { ok })
              : t(`notice.partial.${action}`, { ok, failed: failed.length })
            const detail = failed.slice(0, 3).map(result => {
              const title = snapshot?.rowsById.get(result.sessionId)?.title ?? result.sessionId
              const why = result.code === 'failed' ? t('code.failed', { message: result.message }) : label(t, 'code', result.code)
              return `${title}：${why}`
            }).join('；')
            const more = failed.length > 3 ? t('notice.more', { count: failed.length - 3 }) : ''
            setNotice({ tone: failed.length > 0 ? 'error' : 'info', text: [summary, detail, more].filter(part => part !== '').join(' ') })
            await refresh({ keepSelection: false })
          } catch (cause) {
            setNotice({ tone: 'error', text: t('error.action', { message: messageOf(cause) }) })
          } finally {
            setBusy(false)
          }
        }, [refresh, snapshot, t])

        const startAction = useCallback((action, ids, sectionKey) => {
          if (busy || loading) return
          if (ids.length === 0) {
            setNotice({ tone: 'info', text: t('notice.none') })
            return
          }
          if (action === 'archive' || ids.length > BULK_CONFIRM_THRESHOLD) {
            setPending({ action, ids, sectionKey })
            return
          }
          void runAction(action, ids)
        }, [busy, loading, runAction, t])

        const setMark = useCallback(async (id, done) => {
          setBusy(true)
          try {
            await postJson(ROUTES.mark, { sessionId: id, done })
            setNotice({ tone: 'info', text: done ? t('notice.marked') : t('notice.unmarked') })
            await refresh()
          } catch (cause) {
            setNotice({ tone: 'error', text: t('error.action', { message: messageOf(cause) }) })
          } finally {
            setBusy(false)
          }
        }, [refresh, t])

        const applyThreshold = useCallback(async () => {
          const value = Number(thresholdDraft)
          if (!Number.isInteger(value) || value < MIN_THRESHOLD_DAYS || value > MAX_THRESHOLD_DAYS) {
            setThresholdInvalid(true)
            setNotice({ tone: 'error', text: t('error.threshold', { min: MIN_THRESHOLD_DAYS, max: MAX_THRESHOLD_DAYS }) })
            return
          }
          setThresholdInvalid(false)
          setBusy(true)
          try {
            const data = await postJson(ROUTES.config, { thresholdDays: value })
            setNotice({ tone: 'info', text: t('notice.threshold', { days: data.thresholdDays }) })
            await refresh()
          } catch (cause) {
            setNotice({ tone: 'error', text: t('error.action', { message: messageOf(cause) }) })
          } finally {
            setBusy(false)
          }
        }, [refresh, t, thresholdDraft])

        const thresholdDays = snapshot?.thresholdDays ?? DEFAULT_THRESHOLD_DAYS
        const now = snapshot?.generatedAt ?? Date.now()
        const allSections = useMemo(() => buildSections({
          rows: snapshot?.sessions ?? [],
          workspaces: snapshot?.workspaces ?? [],
          knownWorkspaceIds: snapshot?.workspaceIds ?? new Set(),
          needle,
          workspaceFilter,
          sortMode,
          now,
          thresholdDays,
        }), [snapshot, needle, workspaceFilter, sortMode, now, thresholdDays])
        // In the focused view, only the sections that need a decision show.
        const sections = useMemo(
          () => allSections,
          [allSections],
        )
        const visibleCount = useMemo(
          () => sections.reduce((total, section) => total + section.total, 0),
          [sections],
        )
        const allOpen = sections.every(section => open.has(section.key))

        const toggleSection = useCallback(key => {
          setOpen(previous => {
            const next = new Set(previous)
            if (next.has(key)) next.delete(key)
            else next.add(key)
            return next
          })
        }, [])

        const toggleAll = useCallback(() => {
          setOpen(previous => (
            sections.every(section => previous.has(section.key))
              ? new Set()
              : new Set(sections.map(section => section.key))
          ))
        }, [sections])

        const renderRow = row => {
          const title = row.title ?? t('meta.untitled')
          const meta = describeRow(row, t, thresholdDays)
          const canMark = !row.archived && !row.running
            && (row.markedDone || row.section === 'suggested' || row.section === 'hold')
          return h('div', {
            className: 'dstidy-row',
            key: row.id,
            onClick: () => toggle(row.id),
          },
          h('input', {
            type: 'checkbox',
            className: 'dstidy-check',
            checked: selected.has(row.id),
            onClick: event => event.stopPropagation(),
            onChange: () => toggle(row.id),
            'aria-label': `${title} · ${meta}`,
          }),
          h('div', { className: 'dstidy-row-main' },
            h('div', { className: 'dstidy-row-title', title }, title),
            h('div', { className: 'dstidy-row-meta' },
              h('span', { className: 'dstidy-row-when' }, relativeTime(row.updatedAt, now, t)),
              h('span', { className: 'dstidy-row-why' }, meta))),
          row.current ? h('span', { className: 'dstidy-tag' }, t('tag.current')) : null,
          canMark ? h('button', {
            className: 'dstidy-btn dstidy-btn-link',
            onClick: event => {
              event.stopPropagation()
              void setMark(row.id, !row.markedDone)
            },
            disabled: busy || loading,
            'aria-label': `${row.markedDone ? t('action.unmark') : t('action.mark')}：${title}`,
          }, row.markedDone ? t('action.unmark') : t('action.mark')) : null)
        }

        const renderSection = section => {
          const ids = section.groups.flatMap(group => group.rows.map(row => row.id))
          const selectedIds = ids.filter(id => selected.has(id))
          const allSelected = ids.length > 0 && selectedIds.length === ids.length
          const someSelected = selectedIds.length > 0 && !allSelected
          const titleId = `${idPrefix}-section-${section.key}`
          const count = needle === '' && workspaceFilter === '' ? String(ids.length) : `${ids.length} / ${section.total}`
          const expanded = open.has(section.key)
          // A closed section keeps its name and count on one line: the reader
          // sees that it exists and how much is in it.
          if (!expanded) {
            return h('section', { className: 'dstidy-section', key: section.key, 'data-section': section.key, 'data-open': 'false', 'aria-labelledby': titleId },
              h('button', {
                type: 'button',
                className: 'dstidy-section-toggle',
                'aria-expanded': false,
                'aria-controls': `${titleId}-body`,
                onClick: () => toggleSection(section.key),
              },
              h('span', { className: 'dstidy-section-chevron', 'aria-hidden': true }, '›'),
              h('span', { className: 'dstidy-section-title', id: titleId }, t(`section.${section.key}`)),
              h('span', { className: 'dstidy-section-count' }, count)))
          }
          return h('section', { className: 'dstidy-section', key: section.key, 'data-section': section.key, 'data-open': 'true', 'aria-labelledby': titleId },
            h('div', { className: 'dstidy-section-head' },
              h(SectionCheckbox, {
                checked: allSelected,
                indeterminate: someSelected,
                onChange: event => toggleMany(ids, event.target.checked),
                disabled: ids.length === 0,
                label: t('section.selectAll', { section: t(`section.${section.key}`) }),
              }),
              h('button', {
                type: 'button',
                className: 'dstidy-section-chevron',
                'aria-expanded': true,
                'aria-label': t('control.collapseSection', { section: t(`section.${section.key}`) }),
                onClick: () => toggleSection(section.key),
              }, '‹'),
              h('h2', { className: 'dstidy-section-title', id: titleId }, t(`section.${section.key}`)),
              h('span', { className: 'dstidy-section-count' }, count),
              h('span', { className: 'dstidy-section-actions' }, SECTION_ACTIONS[section.key].map(entry => h('button', {
                key: entry.action,
                className: entry.action === 'archive' ? 'dstidy-btn dstidy-btn-primary' : 'dstidy-btn',
                'data-dstidy-trigger': section.key,
                'aria-disabled': busy || loading || selectedIds.length === 0,
                onClick: () => startAction(entry.action, selectedIds, section.key),
              }, t(entry.label, { count: selectedIds.length }))))),
            h('div', { id: `${titleId}-body` },
              section.groups.length === 0
                ? h('div', { className: 'dstidy-empty' }, needle === '' && workspaceFilter === '' ? t(`empty.${section.key}`) : t('empty.searchSection'))
                : section.groups.map(group => h('div', { key: group.id },
                  h('div', { className: 'dstidy-group-title' }, group.title ?? t('meta.ungrouped')),
                  group.rows.map(renderRow)))))
        }

        return h('div', { className: 'dstidy-root dstidy-page', ref: panelRef, 'aria-busy': loading || busy },
          h('div', { className: 'dstidy-head' },
            h('div', { className: 'dstidy-title-row' },
              h('div', { className: 'dstidy-title' }, t('head.title')),
              h('span', { className: 'dstidy-title-actions' },
                asPage ? h('button', {
                  className: 'dstidy-btn',
                  onClick: () => {
                    try {
                      ctx.layout.selectPanel(null)
                    } catch (error) {
                      console.warn(`[${PLUGIN_ID}] cannot return to the conversation`, error)
                    }
                  },
                }, t('action.back')) : null,
                h('button', {
                  className: 'dstidy-btn',
                  onClick: () => { void refresh() },
                  disabled: loading || busy,
                }, t('control.refresh')))),
            snapshot === null ? null : h('div', { className: 'dstidy-counts' }, t('head.counts', snapshot.counts)),
            snapshot === null ? null : h(OverviewBar, {
              counts: snapshot.counts,
              total: snapshot.counts.active + snapshot.counts.suggested + snapshot.counts.hold + snapshot.counts.archived,
              t,
            }),
            h('div', { className: 'dstidy-controls' },
              h('input', {
                className: 'dstidy-input',
                type: 'search',
                value: query,
                placeholder: t('control.search'),
                onChange: event => changeQuery(event.target.value),
                'aria-label': t('control.search'),
              }),
              h('select', {
                className: 'dstidy-select',
                value: workspaceFilter,
                onChange: event => changeWorkspace(event.target.value),
                'aria-label': t('control.workspace'),
              },
              h('option', { value: '' }, t('control.workspaceAll')),
              (snapshot?.workspaces ?? []).map(workspace => h('option', { key: workspace.id, value: workspace.id }, workspace.title))),
              h('select', {
                className: 'dstidy-select',
                value: sortMode,
                onChange: event => setSortMode(event.target.value),
                'aria-label': t('control.sort'),
              },
              h('option', { value: 'recent' }, t('sort.recent')),
              h('option', { value: 'created' }, t('sort.created')),
              h('option', { value: 'title' }, t('sort.title'))),
              h('div', { className: 'dstidy-threshold', title: t('control.thresholdHint') },
                h('label', { htmlFor: `${idPrefix}-threshold` }, t('control.threshold')),
                h('input', {
                  id: `${idPrefix}-threshold`,
                  className: 'dstidy-input dstidy-input-number',
                  type: 'number',
                  min: MIN_THRESHOLD_DAYS,
                  max: MAX_THRESHOLD_DAYS,
                  value: thresholdDraft,
                  'aria-invalid': thresholdInvalid,
                  onChange: event => setThresholdDraft(event.target.value),
                  onKeyDown: event => { if (event.key === 'Enter') void applyThreshold() },
                }),
                h('button', {
                  className: 'dstidy-btn',
                  onClick: () => { void applyThreshold() },
                  disabled: busy || loading,
                }, t('control.apply'))),
              h('button', {
                className: 'dstidy-btn',
                onClick: () => toggleAll(),
                'aria-expanded': allOpen,
              }, allOpen ? t('control.collapseAll') : t('control.expandAll')),
              h('button', {
                className: 'dstidy-btn dstidy-btn-link',
                onClick: () => setShowLog(value => !value),
                'aria-expanded': showLog,
              }, t('control.log'))),
            notice === null ? null : h('div', {
              className: notice.tone === 'error' ? 'dstidy-notice dstidy-error' : 'dstidy-notice',
              role: 'status',
            }, notice.text),
            error === null || snapshot === null ? null : h('div', { className: 'dstidy-notice dstidy-error', role: 'alert' },
              h('span', null, error),
              h('button', { className: 'dstidy-btn', onClick: () => { void refresh() }, disabled: loading }, t('control.retry'))),
            pending === null ? null : h('div', {
              className: 'dstidy-confirm',
              role: 'group',
              'aria-label': t(`confirm.${pending.action}`, { count: pending.ids.length }),
            },
            h('span', { className: 'dstidy-confirm-text' }, t(`confirm.${pending.action}`, { count: pending.ids.length })),
            h('button', {
              className: 'dstidy-btn dstidy-btn-primary',
              onClick: () => { void runAction(pending.action, pending.ids) },
              disabled: busy || loading,
            }, t('confirm.ok')),
            h('button', {
              className: 'dstidy-btn',
              ref: confirmCancelRef,
              onClick: () => setPending(null),
              disabled: busy,
            }, t('confirm.cancel'))),
            showLog && snapshot !== null
              ? h('div', { className: 'dstidy-log' },
                h('div', { className: 'dstidy-log-title' }, t('log.title', { count: snapshot.log.length })),
                h('div', { className: 'dstidy-log-path' }, t('log.path', { path: snapshot.logPath })),
                h('div', { className: 'dstidy-log-rows' },
                  snapshot.log.length === 0
                    ? h('div', { className: 'dstidy-empty' }, t('log.empty'))
                    : snapshot.log.slice().reverse().map((entry, index) => h('div', {
                      className: 'dstidy-log-row',
                      key: index,
                    }, logLine(entry, t, snapshot.rowsById)))))
              : null),
          h('div', { className: 'dstidy-body' },
            snapshot === null
              ? h('div', { className: error === null ? 'dstidy-empty' : 'dstidy-empty dstidy-error' }, error ?? t('state.loading'))
              : needle !== '' && visibleCount === 0
                ? h('div', { className: 'dstidy-empty' }, t('empty.search'))
                : h('div', null,
                  // When nothing needs a decision, say so plainly: an empty
                  // screen would read as "no sessions at all".
                  visibleCount === 0
                    ? h('div', { className: 'dstidy-empty' }, t('empty.nothingPending', {
                      count: (snapshot.counts.active + snapshot.counts.archived),
                    }))
                    : null,
                  sections.map(renderSection))))
      }
    }

    // `layout` selects the global page; `sidebarRight` opens the panel in the
    // right column; `sidebarRightTabs` owns the tab registry; `uiSession`
    // names the session on screen; `uiWorkspace` archives a session from the
    // row; `slots` and `locale` are the framework's own seats.
    const inject = ['slots', 'locale', 'layout', 'sidebarRight', 'sidebarRightTabs', 'uiSession', 'uiWorkspace']

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${PLUGIN_ID}: dictionaries`)
      const t = ctx.locale.bind(NS)
      const Body = createBody(ctx, t)

      ctx.effect(() => {
        const element = document.createElement('style')
        element.dataset.dshPlugin = PLUGIN_ID
        element.textContent = STYLES
        document.head.append(element)
        return () => element.remove()
      }, `${PLUGIN_ID}: styles`)

      // The right-sidebar tab: the narrow surface, for when the sidebar is open.
      ctx.effect(() => {
        const fiber = ctx.inject(['sidebarRightTabs'], scope => {
          const disposers = []
          const track = value => {
            if (typeof value === 'function') disposers.push(value)
          }
          track(scope.sidebarRightTabs.register({
            id: PLUGIN_ID,
            kind: KIND,
            title: () => t('tab.title'),
            guide: [{
              id: 'open',
              order: 70,
              title: () => t('tab.title'),
              description: () => t('guide.description'),
              icon: TidyIcon,
            }],
          }))
          track(scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
            name: 'sidebar.right.pane.tab',
            key: PLUGIN_ID,
            locale: NS,
          }, Body)))
          return () => {
            for (const dispose of disposers) dispose()
          }
        })
        return () => {
          if (typeof fiber === 'function') fiber()
          else if (fiber !== null && typeof fiber === 'object' && typeof fiber.dispose === 'function') fiber.dispose()
        }
      }, `${PLUGIN_ID}: sidebar tab`)

      // The global page: the wide surface, reachable from the sidebar's panel
      // icons. It replaces the conversation, so it carries the way back.
      ctx.effect(() => {
        const disposePanel = ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ variant: 'page' }),
        }, Body))
        const disposeIcon = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 5,
          label: () => t('panel.title'),
          locale: NS,
        }, TidyIcon))
        return () => {
          disposeIcon()
          disposePanel()
        }
      }, `${PLUGIN_ID}: global page`)

      // The header button: one click from the conversation to the panel. It
      // opens the panel in the right sidebar rather than as a page, so the
      // conversation stays on screen and the sidebar's own collapse button
      // brings it back.
      ctx.effect(() => {
        const dispose = ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: PLUGIN_ID,
          order: 30,
          label: () => t('action.open'),
          locale: NS,
        }, function OpenTidyButton(props) {
          const t2 = typeof props.t === 'function' ? props.t : t
          return h('button', {
            className: 'dstidy-open',
            type: 'button',
            title: t2('action.open'),
            'aria-label': t2('action.open'),
            onClick: () => {
              try {
                ctx.sidebarRight.openTab(KIND)
              } catch (error) {
                console.warn(`[${PLUGIN_ID}] cannot open the panel`, error)
              }
            },
          }, h(TidyIcon, { size: 16 }))
        }))
        return () => dispose()
      }, `${PLUGIN_ID}: header button`)

      // The main sidebar's session rows: what the panel would say about this
      // session, on the hover card, and a button that puts it away while it
      // is in sight. The list itself stays the host's own — its status dot
      // already says what is happening now.
      ctx.effect(() => {
        const dispose = ctx.slots.inject('sidebar.session.row.hover', () => ctx.slots.register({
          name: 'sidebar.session.row.hover',
          id: PLUGIN_ID,
          order: 90,
          label: () => t('action.open'),
          locale: NS,
        }, function SidebarVerdict(props) {
          const t2 = typeof props.t === 'function' ? props.t : t
          const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
          const [verdict, setVerdict] = useState(null)
          useEffect(() => {
            if (sessionId === '') return undefined
            const controller = new AbortController()
            setVerdict(null)
            void getJson(`${ROUTES.verdict}?sessionId=${encodeURIComponent(sessionId)}`, controller.signal)
              .then(data => {
                if (!controller.signal.aborted) setVerdict(data.verdict)
              })
              .catch(() => {
                if (!controller.signal.aborted) setVerdict(null)
              })
            return () => controller.abort()
          }, [sessionId])
          if (verdict === null) return null
          return h('div', { className: 'dstidy-hover' },
            h('span', { className: 'dstidy-hover-dot', 'data-level': verdict.section }),
            h('span', null, verdictText(verdict, t2)))
        }))
        return () => dispose()
      }, `${PLUGIN_ID}: sidebar verdict`)

      // A button that archives the session straight from the row, offered
      // only when the panel would call it archivable. The button is the
      // advice: nothing that still needs work gets one.
      ctx.effect(() => {
        const dispose = ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.row.action',
          id: PLUGIN_ID,
          order: 50,
          label: () => t('action.archive'),
          locale: NS,
        }, function ArchiveRowButton(props) {
          const t2 = typeof props.t === 'function' ? props.t : t
          const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
          const [verdict, setVerdict] = useState(null)
          const [busy, setBusy] = useState(false)
          useEffect(() => {
            if (sessionId === '') return undefined
            const controller = new AbortController()
            setVerdict(null)
            void getJson(`${ROUTES.verdict}?sessionId=${encodeURIComponent(sessionId)}`, controller.signal)
              .then(data => {
                if (!controller.signal.aborted) setVerdict(data.verdict)
              })
              .catch(() => {
                if (!controller.signal.aborted) setVerdict(null)
              })
            return () => controller.abort()
          }, [sessionId])
          if (verdict === null || verdict.section !== 'suggested') return null
          return h('button', {
            type: 'button',
            className: 'dstidy-row-button',
            title: t2('action.archiveRow'),
            'aria-label': `${t2('action.archiveRow')}：${props.displayTitle ?? ''}`,
            disabled: busy,
            onClick: event => {
              event.stopPropagation()
              setBusy(true)
              void ctx.uiWorkspace.archiveSession(sessionId)
                .then(() => { setBusy(false) })
                .catch(() => { setBusy(false) })
            },
          }, h(TidyIcon, { size: 14 }))
        }))
        return () => dispose()
      }, `${PLUGIN_ID}: sidebar archive button`)

      // Mark a session done without opening the panel: the row's menu carries it
      // beside the host's own entries.
      ctx.effect(() => {
        const dispose = ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: PLUGIN_ID,
          order: 450,
          label: () => t('action.mark'),
          locale: NS,
        }, function MarkDoneMenuItem(props) {
          const t2 = typeof props.t === 'function' ? props.t : t
          const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
          const useMenuOpenState = props.useMenuOpenState
          if (typeof useMenuOpenState !== 'function') return null
          const [, setMenuOpen] = useMenuOpenState()
          return h('button', {
            type: 'button',
            role: 'menuitem',
            onClick: () => {
              setMenuOpen(false)
              void postJson(ROUTES.mark, { sessionId, done: true }).catch(() => {})
            },
          }, t2('action.mark'))
        }))
        return () => dispose()
      }, `${PLUGIN_ID}: sidebar mark-done menu item`)
    }

    return { inject, apply }
  },
})
