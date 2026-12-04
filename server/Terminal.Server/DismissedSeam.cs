namespace Terminal.Server;

// U2 provides Store.GetDismissed(userId) (per-user dismissals table). Until it is merged this stub answers an empty
// list so /api/discover/because builds and runs. An instance method of the same name wins over this extension, so
// once U2 is in, this file is dead code: delete it.
internal static class DismissedSeam
{
    public static List<DismissedEntry> GetDismissed(this Store store, string userId) => [];
}
