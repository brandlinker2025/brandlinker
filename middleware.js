/**
 * Serves /ugc/ with HTTP 200.
 * vercel.json sets trailingSlash: false, which would otherwise 308
 * slash URLs before the file is shown. Middleware runs first and
 * returns the same document. /ugc itself is ugc.html via cleanUrls.
 * The matcher is only /ugc/, so the inner fetch cannot re-enter.
 */

export const config = {
  matcher: ["/ugc/"],
};

export default async function middleware(request) {
  const origin = new URL(request.url).origin;
  const headers = { accept: "text/html" };
  let upstream = await fetch(new URL("/ugc.html", origin), {
    redirect: "manual",
    headers,
  });

  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get("location");
    if (location) {
      upstream = await fetch(new URL(location, origin), {
        redirect: "manual",
        headers,
      });
    }
  }

  const body = await upstream.arrayBuffer();
  const contentType = upstream.headers.get("content-type") || "text/html; charset=utf-8";
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": contentType,
      "cache-control": "public, max-age=0, must-revalidate",
      "x-content-type-options": "nosniff",
    },
  });
}
