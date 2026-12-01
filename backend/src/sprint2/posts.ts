import express from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../auth/middleware.js";
import { createUserStore } from "../auth/users.js";
import { createTokenService } from "../auth/tokens.js";
import { ApiError } from "../leetcode.js";
import type { SprintOptions } from "../sprint1.js";
import { transaction, postGate, uuid } from "./db.js";
export const complexities = [
  "O(1)",
  "O(log n)",
  "O(n)",
  "O(n log n)",
  "O(n^2)",
  "O(n^3)",
  "O(2^n)",
  "O(n!)",
];
export function postSelection(viewer = "$3") {
  return `SELECT p.id,pr.slug AS "problemSlug",p.user_id AS "authorId",COALESCE(a.username,'Member') AS "authorName",p.title,p.comment,p.code,p.language,p.time_complexity AS "timeComplexity",p.space_complexity AS "spaceComplexity",p.created_at AS "createdAt",p.updated_at AS "updatedAt",
    (SELECT count(*)::int FROM post_votes v WHERE v.post_id=p.id) AS votes,
    EXISTS(SELECT 1 FROM post_votes v WHERE v.post_id=p.id AND v.user_id=${viewer}) AS voted,
    (SELECT count(*)::int FROM post_comments c WHERE c.post_id=p.id AND NOT c.deleted) AS "commentCount"
    FROM posts p JOIN problems pr ON pr.id=p.problem_id LEFT JOIN leetcode_accounts a ON a.user_id=p.user_id`;
}
export function postOrder(sort: unknown) {
  if (sort === undefined || sort === "votes")
    return "votes DESC,p.created_at DESC,p.id";
  if (sort === "newest") return "p.created_at DESC,p.id";
  if (sort === "complexity") {
    const order =
      "ARRAY['O(1)','O(log n)','O(n)','O(n log n)','O(n^2)','O(n^3)','O(2^n)','O(n!)']";
    return `array_position(${order},p.time_complexity) ASC NULLS LAST,array_position(${order},p.space_complexity) ASC NULLS LAST,votes DESC,p.created_at DESC,p.id`;
  }
  throw new ApiError(
    400,
    "invalid",
    "Sort must be votes, newest, or complexity.",
  );
}
const commentSql = `SELECT c.id,c.parent_id AS "parentId",c.user_id AS "authorId",COALESCE(a.username,'Member') AS "authorName",c.body,c.deleted,c.created_at AS "createdAt" FROM post_comments c LEFT JOIN leetcode_accounts a ON a.user_id=c.user_id`;
export function createPostSocialRouter(options: SprintOptions) {
  const r = express.Router();
  const db = options.database;
  r.use((req, _res, next) => {
    if (
      !/^\/problems\/[^/]+\/posts\/[^/]+\/(vote|comments)(\/|$)/.test(req.path)
    )
      next("router");
    else next();
  });
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  r.use(
    requireAuth(createUserStore(db), createTokenService(options.jwtSecret)),
    express.json({ limit: "8kb" }),
  );
  r.use(
    rateLimit({
      windowMs: 60000,
      limit: 100,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  r.post("/problems/:slug/posts/:id/vote", async (req, res) => {
    const result = await transaction(db, async (c) => {
      const p = await postGate(
        c,
        res.locals.user.id,
        req.params.slug,
        req.params.id,
      );
      if (p.author === res.locals.user.id)
        throw new ApiError(403, "self_vote", "You can't upvote your own post.");
      await c.query("SELECT id FROM posts WHERE id=$1 FOR UPDATE", [p.id]);
      const removed = await c.query(
        "DELETE FROM post_votes WHERE post_id=$1 AND user_id=$2",
        [p.id, res.locals.user.id],
      );
      if (!removed.rowCount)
        await c.query("INSERT INTO post_votes(post_id,user_id) VALUES($1,$2)", [
          p.id,
          res.locals.user.id,
        ]);
      return {
        votes: (
          await c.query(
            "SELECT count(*)::int AS count FROM post_votes WHERE post_id=$1",
            [p.id],
          )
        ).rows[0].count,
        voted: !removed.rowCount,
      };
    });
    res.json(result);
  });
  r.get("/problems/:slug/posts/:id/comments", async (req, res) => {
    await postGate(db, res.locals.user.id, req.params.slug, req.params.id);
    const rows = (
      await db.query(
        `${commentSql} WHERE c.post_id=$1 ORDER BY c.created_at,c.id`,
        [req.params.id],
      )
    ).rows;
    res.json(
      rows
        .filter((c) => !c.parentId)
        .map((c) => ({
          ...c,
          replies: rows.filter((reply) => reply.parentId === c.id),
        })),
    );
  });
  r.post("/problems/:slug/posts/:id/comments", async (req, res) => {
    const body = req.body?.body;
    const parent = req.body?.parentId ?? null;
    if (
      typeof body !== "string" ||
      body.trim().length < 1 ||
      body.trim().length > 1000
    )
      throw new ApiError(
        400,
        "invalid",
        "Comments must contain 1 to 1000 characters.",
      );
    if (parent !== null) uuid(parent);
    const id = await transaction(db, async (c) => {
      await postGate(c, res.locals.user.id, req.params.slug, req.params.id);
      if (parent) {
        const p = (
          await c.query(
            "SELECT parent_id,deleted FROM post_comments WHERE id=$1 AND post_id=$2 FOR UPDATE",
            [parent, req.params.id],
          )
        ).rows[0];
        if (!p || p.deleted)
          throw new ApiError(404, "not_found", "Comment not found.");
        if (p.parent_id)
          throw new ApiError(
            400,
            "too_deep",
            "You can only reply to top-level comments.",
          );
      }
      return (
        await c.query(
          "INSERT INTO post_comments(post_id,user_id,parent_id,body) VALUES($1,$2,$3,$4) RETURNING id",
          [req.params.id, res.locals.user.id, parent, body.trim()],
        )
      ).rows[0].id;
    });
    res
      .status(201)
      .json((await db.query(`${commentSql} WHERE c.id=$1`, [id])).rows[0]);
  });
  r.delete(
    "/problems/:slug/posts/:id/comments/:commentId",
    async (req, res) => {
      uuid(req.params.commentId);
      await transaction(db, async (c) => {
        await postGate(c, res.locals.user.id, req.params.slug, req.params.id);
        const row = (
          await c.query(
            "SELECT user_id FROM post_comments WHERE id=$1 AND post_id=$2 FOR UPDATE",
            [req.params.commentId, req.params.id],
          )
        ).rows[0];
        if (!row) return;
        if (row.user_id !== res.locals.user.id)
          throw new ApiError(
            403,
            "forbidden",
            "You can only delete your own comments.",
          );
        // Soft deletion keeps replies and their context, including concurrent replies.
        await c.query(
          "UPDATE post_comments SET body='',deleted=true WHERE id=$1",
          [req.params.commentId],
        );
      });
      res.status(204).end();
    },
  );
  return r;
}
