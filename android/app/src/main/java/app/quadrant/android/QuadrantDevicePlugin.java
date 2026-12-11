package app.quadrant.android;

import android.graphics.Rect;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "QuadrantDevice")
public class QuadrantDevicePlugin extends Plugin {
    @PluginMethod
    public void getSmallestWidth(PluginCall call) {
        var activity = getActivity();
        var resources = activity.getResources();
        int smallestWidthDp = resources.getConfiguration().smallestScreenWidthDp;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // Use the full display bounds even when the app is in split screen.
            Rect bounds = activity.getWindowManager().getMaximumWindowMetrics().getBounds();
            smallestWidthDp = (int) (Math.min(bounds.width(), bounds.height()) / resources.getDisplayMetrics().density);
        }
        JSObject result = new JSObject();
        result.put("smallestWidthDp", smallestWidthDp);
        call.resolve(result);
    }
}
