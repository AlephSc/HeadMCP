import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      service: "headmcp",
      status: "initializing",
      timestamp: new Date().toISOString(),
    },
    { status: 200 },
  );
}
