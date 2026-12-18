import { describe, expect, test } from "bun:test";
import { scope } from "@schema-pop/schema";
import { wgsl } from "@schema-pop/schema";
import { Sandblaster } from "../src";
import { artifactReport } from "../src/report";

function buildArtifact() {
	const $ = scope({
		...wgsl.import(),
		Particle: { position: "vec2f", velocity: "vec2f" },
		Frame: { dt: "f32", time: "f32", aspect: "f32", pointSize: "f32" },
		Odd: { a: "u32", b: "u32", c: "u32" },
	});
	const engine = Sandblaster.create($);
	const particles = engine.buffer(engine.type("Particle"), {
		label: "particles",
		count: 128,
	});
	const frame = engine.buffer(engine.type("Frame"), { label: "frame" });
	const odd = engine.buffer(engine.type("Odd"), { label: "odd" });
	engine.buffer(engine.type("u32"), { label: "scratch" });

	engine.compute({
		label: "simulate",
		resources: {
			particles,
			frame: { resource: frame, buffer: { type: "uniform" } },
			odd: { resource: odd, buffer: { type: "uniform" } },
		},
		compute: {
			params: engine.type({ id: "global_invocation_id" }),
			workgroupSize: 64,
			code: "var p = particles[id.x];",
		},
	});
	return JSON.parse(engine.serialize(engine.link()));
}

describe("artifactReport", () => {
	test("renders programs, bindings and buffers", () => {
		const html = artifactReport(buildArtifact());

		expect(html.startsWith("<!doctype html>")).toBe(true);
		expect(html).toContain("<title>Sandblaster artifact</title>");
		expect(html).toContain("simulate");
		expect(html).toContain('id="program-compute-0"');
		expect(html).toContain('id="buffer-0"');
		expect(html).toContain('id="type-particle"');
		// Generated WGSL is included, highlighted and escaped: `var<` becomes a
		// keyword span followed by an entity, never a live tag.
		expect(html).toContain("@workgroup_size");
		expect(html).toContain(`<span class="k">var</span>&lt;`);
		expect(html).toContain(`<span class="ln">`);
	});

	test("escapes every angle bracket coming out of WGSL", () => {
		const html = artifactReport(buildArtifact());
		const body = html.slice(html.indexOf("<h2>Programs"));
		// array<Particle> must never reach the document as a live tag.
		expect(body).not.toMatch(/<array/);
		expect(html).toContain("array&lt;Particle&gt;");
	});

	test("escapes hostile labels rather than emitting them", () => {
		const $ = scope({ ...wgsl.import(), Value: { n: "u32" } });
		const engine = Sandblaster.create($);
		const value = engine.buffer(engine.type("Value"), {
			label: "<script>alert(1)</script>",
		});
		engine.compute({
			label: "<img src=x onerror=alert(2)>",
			resources: { value },
			compute: { workgroupSize: 1, code: "" },
		});

		const html = artifactReport(JSON.parse(engine.serialize(engine.link())));
		expect(html).not.toContain("<script>alert(1)</script>");
		expect(html).not.toContain("<img src=x");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(html).toContain("&lt;img src=x onerror=alert(2)&gt;");
	});

	test("cross-references buffers and the programs that bind them", () => {
		const html = artifactReport(buildArtifact());
		// The bindings matrix links both ways.
		expect(html).toContain('href="#program-compute-0"');
		expect(html).toContain('href="#buffer-0"');
		expect(html).toContain("read_write");
		expect(html).toContain("uniform");
	});

	test("flags a buffer no program binds", () => {
		const html = artifactReport(buildArtifact());
		expect(html).toContain(`<span class="tag warn">unused</span>`);
	});

	test("flags a uniform record that is not a multiple of 16 bytes", () => {
		const html = artifactReport(buildArtifact());
		// Frame is 16 B and must not be flagged; Odd is 12 B and must be.
		expect(html).toContain("not a multiple of 16");
		const oddSection = html.slice(html.indexOf('id="buffer-2"'));
		expect(oddSection.slice(0, oddSection.indexOf("</section>")))
			.toContain("not a multiple of 16");
	});

	test("reports the stride the engine will actually allocate", () => {
		const html = artifactReport(buildArtifact());
		const particles = html.slice(html.indexOf('id="buffer-0"'));
		const section = particles.slice(0, particles.indexOf("<h4>Layout plan"));
		// 128 records of a 16-byte struct.
		expect(section).toContain("<code>16 B</code>");
		expect(section).toContain("2048 B");
	});

	test("keeps the generated WGSL collapsed behind a disclosure", () => {
		const html = artifactReport(buildArtifact());
		expect(html).toContain(`<details class="source">`);
		// No `open` attribute: a long shader must not push the page down.
		expect(html).not.toContain(`<details class="source" open`);
		const details = html.slice(html.indexOf(`<details class="source">`));
		expect(details.slice(0, details.indexOf("</details>")))
			.toContain(`<pre class="wgsl">`);
		expect(html).toContain("max-height:60vh");
	});

	test("puts the navigation in a sticky column beside the content", () => {
		const html = artifactReport(buildArtifact());
		expect(html).toContain(`<aside class="sidebar">`);
		expect(html).toContain(`<main class="content" id="top">`);
		expect(html).toContain("position:sticky");
		// Grouped rather than one flat list of everything.
		expect(html).toContain(`<p class="nav-label">Programs</p>`);
		expect(html).toContain(`<p class="nav-label">Buffers</p>`);
		expect(html).toContain(`href="#bindings"`);
	});

	test("lays the plan's types out in a grid", () => {
		const html = artifactReport(buildArtifact());
		expect(html).toContain(`<div class="types">`);
		expect(html).toContain("grid-template-columns:repeat(auto-fill,minmax(300px,1fr))");
	});

	test("accepts the serialized string and is deterministic", () => {
		const artifact = buildArtifact();
		const fromObject = artifactReport(artifact);
		const fromString = artifactReport(JSON.stringify(artifact));
		expect(fromString).toBe(fromObject);
	});

	test("renders an artifact with nothing in it", () => {
		const html = artifactReport({
			format: "sandblaster",
			version: 1,
			buffers: [],
			programs: [],
		});
		expect(html).toContain("defines no programs");
		expect(html).toContain("defines no buffers");
	});

	test("rejects anything that is not an artifact", () => {
		expect(() => artifactReport("null")).toThrow(/expected an object/);
		expect(() => artifactReport({ format: "nope" })).toThrow(/artifact format/);
		expect(() => artifactReport({ format: "sandblaster", version: 1 }))
			.toThrow(/must be arrays/);
	});
});
