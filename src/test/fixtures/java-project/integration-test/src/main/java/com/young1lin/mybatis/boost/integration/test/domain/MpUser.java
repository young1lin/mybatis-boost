package com.young1lin.mybatis.boost.integration.test.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.io.Serializable;

/**
 * MyBatis-Plus entity mapped to the existing {@code user} table (see db.sql / data.sql).
 * Deliberately separate from {@link User} so the plain-MyBatis entity stays annotation-free.
 */
@Data
@TableName("`user`")
public class MpUser implements Serializable {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String name;

    private Integer age;
}
