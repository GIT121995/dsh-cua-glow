# Third-party notices

This local plugin adapts the Computer Use animation implementation from
`@deepseek-ai/dsh-cua-animations` 0.3.0-rc.2 (MIT, Copyright (c) 2026 DeepSeek).

- `animator.js` and the event wiring in `index.js` are adapted from that package's
  `src/animator.ts` and `src/index.ts`.
- `native/` is copied from that package. The Windows animator was built from its
  `native/windows/animator/CuaAnimator.csproj` project into `native/bin/win32-x64/`.
- The original MIT license is reproduced in `LICENSE.upstream`.

Local changes: a self-contained Host entry point and process manager without
runtime imports from DSH packages, plus a bundle patch that disables the inert
built-in animation row so only this copy draws the overlays.

To build the same upstream Windows project without a .NET SDK, two .NET
Core-only calls in `WindowFeedback.cs` were made net48-compatible via
`Net48Compat.cs` and `Dictionary.TryGetValue` + `Remove`; `App.config` provides
the assembly binding redirects the SDK would otherwise generate automatically.
The compiled executable embeds the upstream `app.manifest`.

`WindowFeedback.PlaceAbove` was also split into separate show/geometry and
Z-order calls, with a fallback when Windows denies cross-process relative
Z-order placement. Without this, an `ERROR_ACCESS_DENIED` from the combined
Z-order call left the 1×1 overlay window invisible.

The local revision then makes the border cover the whole screen and adds
`border_sparkles` to `BorderColor.h`: 24 procedural cyan/white sparks animated by
the shader clock along the screen-edge glow band. Continuous 30 fps redraw is
limited to the lit screen border in `WindowBorder`.
