import { NextRequest, NextResponse } from "next/server";
import { buildCatalog } from "@/lib/catalog";

type Payload = {
  headers?: string[];
  rows?: Record<string, string>[];
};

export async function POST(request: NextRequest) {
  try {
    const data = (await request.json()) as Payload;
    if (!data.headers || !Array.isArray(data.headers) || !data.headers.length) {
      return NextResponse.json(
        { error: "Template headers are required." },
        { status: 400 }
      );
    }

    if (!data.rows || !Array.isArray(data.rows) || !data.rows.length) {
      return NextResponse.json(
        { error: "At least one raw data row is required." },
        { status: 400 }
      );
    }

    const catalog = buildCatalog(
      data.headers.map((header) => header.trim()).filter(Boolean),
      data.rows.map((row) => Object.fromEntries(
        Object.entries(row).map(([key, value]) => [key.trim(), (value ?? "").toString()])
      ))
    );

    return NextResponse.json({ catalog });
  } catch (error) {
    console.error("Catalog processing failed:", error);
    return NextResponse.json(
      { error: "Failed to process catalog data." },
      { status: 500 }
    );
  }
}

