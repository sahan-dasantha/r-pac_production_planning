from rest_framework import serializers
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer


class DepartmentTokenObtainPairSerializer(TokenObtainPairSerializer):

    # The React login page will send the selected department.
    department = serializers.CharField(write_only=True)

    def validate(self, attrs):

        # Convert the department to uppercase.
        department = attrs.get("department", "").strip().upper()

        # First verify the username and password.
        data = super().validate(attrs)

        # Then check whether the user belongs to that department.
        if not self.user.groups.filter(name=department).exists():
            raise AuthenticationFailed(
                "This account is not authorized for this department."
            )

        # Return user information along with the JWT tokens.
        data["user"] = {
            "username": self.user.username,
            "first_name": self.user.first_name,
            "last_name": self.user.last_name,
            "email": self.user.email,
            "department": department,
            "departments": list(
                self.user.groups.values_list("name", flat=True)
            ),
        }

        return data