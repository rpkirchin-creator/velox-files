Example:File / Folder Permissions :Break Down of drwx------ (chmod 0700)

drwx------ (or chmod 0700) is a Linux/Unix file permission setting that gives the owner full control over a directory while completely locking out all other users.

Breaking down drwx------

The 10 characters are split into four parts:
• d (File Type): Indicates this item is a directory (folder), not a regular file (which would show -).
• rwx (Owner Permissions): The user who owns the directory has read (view contents), write (add/delete files inside), and execute (enter/cd into the directory) access.
• --- (Group Permissions): Members of the directory's assigned group have no read, write, or execute access.
• --- (Others Permissions): Everyone else on the system has no access at all.

Understanding the number 0700

When running chmod 0700, each digit maps to a specific role and permission value (read = 4, write = 2, execute = 1):

Digit	Role	Calculation	Meaning
0	Special modes	0	No special flags (setuid, setgid, or sticky bit) are active.
7	Owner	4 + 2 + 1 = 7	Full read, write, and execute (rwx).
0	Group	0 + 0 + 0 = 0	No permissions (---).
0	Others	0 + 0 + 0 = 0	No permissions (---).

(Note: Typing chmod 700 does the exact same thing as chmod 0700—the leading zero is optional unless you are clearing existing special bits.)

When to use it

Use 0700 for private folders that contain sensitive data—such as ~/.ssh directories, private encryption keys, or personal home directories on a shared server—where only your user account (and root) should be able to view or open the folder.
