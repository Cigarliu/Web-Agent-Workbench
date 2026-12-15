// Plain extension factory. The caller supplies storage, consent and receipt lookup.
export const pageCount = 240
export function createBookmarkExtension(host) {
  return {
    id: 'reading',
    version: '1.0.0',
    prompts: [
      {
        id: 'reading_hint',
        title: '阅读助手',
        enabled: true,
        text: '书签以阅读器为准。只有用户要求修改时才保存。若写入结果不明，提示核对回执，勿重复写入。',
      },
    ],
    skills: [
      {
        name: 'reading-guide',
        description: '根据书签计算阅读进度和剩余页数',
        body: '书签标识已读完的最后一页。进度等于 page 除以 total，剩余页数等于 total 减去 page。',
      },
    ],
    tools: [
      {
        name: 'bookmark_read',
        description: '读取本书已读页码 page、总页数 total 和当前业务版本 revision。',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        run: () => host.read(),
      },
      {
        name: 'bookmark_set',
        description: '保存本书的已读页码。revision 取自阅读器的当前版本。需要用户确认。',
        effect: 'write',
        resourceKey: () => 'book/demo',
        inputSchema: {
          type: 'object',
          required: ['page', 'revision'],
          additionalProperties: false,
          properties: {
            page: { type: 'integer', minimum: 1, maximum: pageCount },
            revision: { type: 'integer', minimum: 0 },
          },
        },
        authorize: (args, ctx) => host.approve(args, ctx),
        run: (args, ctx) => host.save(args, ctx),
        reconcile: (ctx) => host.lookup(ctx),
      },
    ],
  }
}
