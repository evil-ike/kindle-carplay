package app.dash;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Opens Dash when the tablet turns on (can be switched off in Settings). */
public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        if (!c.getSharedPreferences("dash", Context.MODE_PRIVATE).getBoolean("bootStart", true)) return;
        Intent a = new Intent(c, MainActivity.class);
        a.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        c.startActivity(a);
    }
}
