package io.github.mijuu.geminilite;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.SweepGradient;
import android.graphics.Typeface;
import android.view.View;
import android.view.ViewOutlineProvider;

public class UsageOrbView extends View {
    private final Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint trackPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint arcPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint timePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint capPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private static final int[] GEMINI_COLORS = {0xFF4285F4, 0xFF9B72CB, 0xFFD96570, 0xFFF9AB00};
    private SweepGradient arcShader;
    private final float density;
    private final float ringStroke;
    private int pct = -1;
    private String time = "--:--";
    private String caption = "";

    public UsageOrbView(Context ctx) {
        super(ctx);
        density = ctx.getResources().getDisplayMetrics().density;
        ringStroke = 4.5f * density;

        bgPaint.setColor(0xFFFFFFFF);

        trackPaint.setStyle(Paint.Style.STROKE);
        trackPaint.setStrokeWidth(ringStroke);
        trackPaint.setColor(0xFFE8EAED);

        arcPaint.setStyle(Paint.Style.STROKE);
        arcPaint.setStrokeWidth(ringStroke);
        arcPaint.setStrokeCap(Paint.Cap.ROUND);
        arcPaint.setColor(0xFF9AA0A6);

        timePaint.setColor(0xFF202124);
        timePaint.setTextAlign(Paint.Align.CENTER);
        timePaint.setTextSize(13f * density);
        timePaint.setTypeface(Typeface.DEFAULT_BOLD);

        capPaint.setColor(0xFF5F6368);
        capPaint.setTextAlign(Paint.Align.CENTER);
        capPaint.setTextSize(9f * density);

        setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, Outline outline) {
                outline.setOval(0, 0, view.getWidth(), view.getHeight());
            }
        });
        setElevation(7f * density);
    }

    public void setData(int pct, String time, String caption) {
        this.pct = pct;
        this.time = time == null ? "--:--" : time;
        this.caption = caption == null ? "" : caption;
        invalidate();
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        arcShader = new SweepGradient(w / 2f, h / 2f, GEMINI_COLORS, null);
        Matrix m = new Matrix();
        m.postRotate(-90f, w / 2f, h / 2f);
        arcShader.setLocalMatrix(m);
        arcPaint.setShader(arcShader);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        float w = getWidth();
        float h = getHeight();
        float cx = w / 2f;
        float cy = h / 2f;

        canvas.drawCircle(cx, cy, Math.min(w, h) / 2f - 0.5f * density, bgPaint);

        float inset = ringStroke / 2f + 2.5f * density;
        rect.set(inset, inset, w - inset, h - inset);
        canvas.drawOval(rect, trackPaint);
        if (pct >= 0) {
            float sweep = 360f * Math.max(0, Math.min(100, pct)) / 100f;
            canvas.drawArc(rect, -90f, sweep, false, arcPaint);
        }

        float timeH = timePaint.getTextSize() * 0.74f;
        float capH = caption.isEmpty() ? 0f : capPaint.getTextSize() * 0.78f;
        float gap = caption.isEmpty() ? 0f : 1.5f * density;
        float top = cy - (timeH + gap + capH) / 2f;
        canvas.drawText(time, cx, top + timeH, timePaint);
        if (!caption.isEmpty()) {
            canvas.drawText(caption, cx, top + timeH + gap + capH, capPaint);
        }
    }
}
