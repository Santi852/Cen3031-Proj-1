import { apiFetch as requestApi } from "./apiClient";
export const COMMENT_MAX = 1000;
export class PostSocialError extends Error {}
function apiFetch<T>(...args: Parameters<typeof requestApi>): Promise<T> {
  return requestApi<T>(...args).catch((error: unknown) => {
    throw new PostSocialError(
      error instanceof Error ? error.message : "Request failed. Try again.",
    );
  });
}
export type Comment = {
  id: string;
  parentId: string | null;
  authorId: string;
  authorName: string;
  body: string;
  deleted: boolean;
  createdAt: string;
};
export type CommentThread = Comment & { replies: Comment[] };
const path = (slug: string, id: string) =>
  `/problems/${encodeURIComponent(slug)}/posts/${encodeURIComponent(id)}`;
export function toggleVote(post: {
  id: string;
  problemSlug: string;
}): Promise<{ votes: number; voted: boolean }> {
  return apiFetch(`${path(post.problemSlug, post.id)}/vote`, {
    method: "POST",
  });
}
export function listComments(
  slug: string,
  postId: string,
): Promise<CommentThread[]> {
  return apiFetch(`${path(slug, postId)}/comments`);
}
export function validateComment(body: string): string | null {
  if (!body.trim()) return "Write something first.";
  return body.trim().length > COMMENT_MAX
    ? `Keep it under ${COMMENT_MAX} characters.`
    : null;
}
export function addComment(
  slug: string,
  postId: string,
  body: string,
  parentId: string | null = null,
): Promise<Comment> {
  return apiFetch(`${path(slug, postId)}/comments`, {
    method: "POST",
    body: { body, parentId },
  });
}
export function deleteComment(
  slug: string,
  postId: string,
  commentId: string,
): Promise<void> {
  return apiFetch(
    `${path(slug, postId)}/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" },
  );
}
